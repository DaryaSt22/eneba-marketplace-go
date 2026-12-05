// Instrument a disposable Go source tree with one native coverage block per edge.
package main

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"go/ast"
	"go/importer"
	"go/parser"
	"go/token"
	"go/types"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
)

const probeImport = "marketplace/internal/branchprobe"
const probeAlias = "_marketplaceBranch"

type packageFiles struct {
	Dir, ImportPath, Export string
	GoFiles                 []string
	Module                  *struct{ Main bool }
}

type branch struct {
	File      string `json:"file"`
	Line      int    `json:"line"`
	Column    int    `json:"column"`
	Outcome   string `json:"outcome"`
	ProbeLine int    `json:"probeLine"`
}

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: branch-instrument MANIFEST (from the server module)")
		os.Exit(2)
	}
	if err := instrumentModule(os.Args[1]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func instrumentModule(manifest string) error {
	packages, err := listPackages()
	if err != nil {
		return err
	}
	root, err := os.Getwd()
	if err != nil {
		return err
	}
	exports := make(map[string]string, len(packages))
	for _, pkg := range packages {
		exports[pkg.ImportPath] = pkg.Export
	}
	slices.SortFunc(packages, func(a, b packageFiles) int {
		return cmp.Compare(a.ImportPath, b.ImportPath)
	})
	var points []branch
	for _, pkg := range packages {
		if pkg.Module != nil && pkg.Module.Main {
			if err := instrumentPackage(root, pkg, exports, &points); err != nil {
				return err
			}
		}
	}
	if len(points) == 0 {
		return errors.New("no application branch probes were generated")
	}
	if err := writeProbes(points); err != nil {
		return err
	}
	data, err := json.MarshalIndent(points, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(manifest, append(data, '\n'), 0o644)
}

func listPackages() ([]packageFiles, error) {
	command := exec.Command("go", "list", "-json", "-deps", "-export", "./...")
	command.Stderr = os.Stderr
	data, err := command.Output()
	if err != nil {
		return nil, fmt.Errorf("list server packages: %w", err)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	var packages []packageFiles
	for {
		var pkg packageFiles
		if err := decoder.Decode(&pkg); err != nil {
			if errors.Is(err, io.EOF) {
				return packages, nil
			}
			return nil, err
		}
		packages = append(packages, pkg)
	}
}

func instrumentPackage(root string, pkg packageFiles, exports map[string]string, points *[]branch) error {
	fset := token.NewFileSet()
	files := make([]*ast.File, 0, len(pkg.GoFiles))
	for _, name := range pkg.GoFiles {
		filename := filepath.Join(pkg.Dir, name)
		file, err := parser.ParseFile(fset, filename, nil, parser.SkipObjectResolution)
		if err != nil {
			return err
		}
		files = append(files, file)
	}
	info := types.Info{Types: make(map[ast.Expr]types.TypeAndValue)}
	conf := types.Config{
		Sizes: types.SizesFor("gc", runtime.GOARCH),
		Importer: importer.ForCompiler(fset, "gc", func(path string) (io.ReadCloser, error) {
			return os.Open(exports[path])
		}),
	}
	if _, err := conf.Check(pkg.ImportPath, fset, files, &info); err != nil {
		return err
	}

	for _, file := range files {
		where := fset.File(file.Pos())
		relative, err := filepath.Rel(root, where.Name())
		if err != nil {
			return err
		}
		editor := fileProbes{where, filepath.ToSlash(relative), info.Types, points, make(map[int][]string)}
		if err := editor.instrument(file); err != nil {
			return err
		}
	}
	return nil
}

type fileProbes struct {
	where  *token.File
	name   string
	types  map[ast.Expr]types.TypeAndValue
	points *[]branch
	edits  map[int][]string
}

func (f fileProbes) insert(pos token.Pos, code string) {
	offset := f.where.Offset(pos)
	f.edits[offset] = append(f.edits[offset], code)
}

func (f fileProbes) point(pos token.Pos, outcome string) int {
	location := f.where.PositionFor(pos, false)
	*f.points = append(*f.points, branch{File: f.name, Line: location.Line, Column: location.Column, Outcome: outcome})
	return len(*f.points)
}

func (f fileProbes) condition(expr ast.Expr, pos token.Pos, decision string) {
	if expr == nil || f.types[expr].Value != nil {
		return // Compile-time constants have no runtime decision.
	}
	yes := f.point(pos, decision+" true")
	no := f.point(pos, decision+" false")
	f.insert(expr.Pos(), fmt.Sprintf("%s.Bool(%d, %d, ", probeAlias, yes, no))
	f.insert(expr.End(), ")")
}

func (f fileProbes) hit(pos token.Pos, id int) {
	f.insert(pos, fmt.Sprintf("\n%s.Hit(%d)\n", probeAlias, id))
}

func (f fileProbes) cases(body *ast.BlockStmt, kind string) {
	hasDefault := false
	for _, stmt := range body.List {
		clause := stmt.(*ast.CaseClause)
		outcome := kind + " case"
		if len(clause.List) == 0 {
			hasDefault = true
			outcome = kind + " default"
		}
		f.hit(clause.Colon+1, f.point(clause.Pos(), outcome))
	}
	if !hasDefault {
		id := f.point(body.Rbrace, kind+" no match")
		f.insert(body.Rbrace, fmt.Sprintf("\ndefault:\n%s.Hit(%d)\n", probeAlias, id))
	}
}

func (f fileProbes) instrument(file *ast.File) error {
	ranges := make(map[*ast.RangeStmt]string)
	var failure error
	ast.PreorderStack(file, nil, func(node ast.Node, parents []ast.Node) bool {
		if failure != nil {
			return false
		}
		switch n := node.(type) {
		case *ast.Ident:
			if strings.HasPrefix(n.Name, probeAlias) {
				failure = fmt.Errorf("reserved probe identifier at %s", f.where.Position(n.Pos()))
			}
		case *ast.IfStmt:
			f.condition(n.Cond, n.If, "if")
		case *ast.ForStmt:
			f.condition(n.Cond, n.For, "for")
		case *ast.BinaryExpr:
			if n.Op == token.LAND || n.Op == token.LOR {
				f.condition(n.X, n.OpPos, n.Op.String()+" left operand")
			}
		case *ast.SwitchStmt:
			f.cases(n.Body, "switch")
		case *ast.TypeSwitchStmt:
			f.cases(n.Body, "type switch")
		case *ast.CommClause:
			outcome := "select case"
			if n.Comm == nil {
				outcome = "select default"
			}
			f.hit(n.Colon+1, f.point(n.Pos(), outcome))
		case *ast.RangeStmt:
			next := f.point(n.For, "range next")
			exhausted := f.point(n.For, "range exhausted")
			broken := fmt.Sprintf("%sBroke%d", probeAlias, next)
			ranges[n] = broken
			f.insert(n.Pos(), "{\n"+broken+" := false\n")
			f.hit(n.Body.Lbrace+1, next)
			f.insert(n.End(), fmt.Sprintf("\nif !%s { %s.Hit(%d) }\n}", broken, probeAlias, exhausted))
		case *ast.BranchStmt:
			if n.Label != nil || n.Tok == token.GOTO || n.Tok == token.FALLTHROUGH {
				failure = fmt.Errorf("unsupported branch %s at %s", n.Tok, f.where.Position(n.Pos()))
			} else if n.Tok == token.BREAK {
				f.trackBreak(n, parents, ranges)
			}
		case *ast.LabeledStmt:
			if _, rangeLabel := n.Stmt.(*ast.RangeStmt); rangeLabel {
				failure = fmt.Errorf("unsupported labeled range at %s", f.where.Position(n.Pos()))
			}
		}
		return failure == nil
	})
	if failure != nil || len(f.edits) == 0 {
		return failure
	}
	f.insert(file.Name.End(), fmt.Sprintf("\n\nimport %s %q\n", probeAlias, probeImport))
	return f.write()
}

func (f fileProbes) trackBreak(stmt *ast.BranchStmt, parents []ast.Node, ranges map[*ast.RangeStmt]string) {
	for _, parent := range slices.Backward(parents) {
		switch loop := parent.(type) {
		case *ast.RangeStmt:
			f.insert(stmt.Pos(), ranges[loop]+" = true; ")
			return
		case *ast.ForStmt, *ast.SwitchStmt, *ast.TypeSwitchStmt, *ast.SelectStmt:
			return
		}
	}
}

func (f fileProbes) write() error {
	original, err := os.ReadFile(f.where.Name())
	if err != nil {
		return err
	}
	positions := make([]int, 0, len(f.edits))
	for offset := range f.edits {
		positions = append(positions, offset)
	}
	slices.Sort(positions)
	var code bytes.Buffer
	previous := 0
	for _, offset := range positions {
		code.Write(original[previous:offset])
		for _, edit := range f.edits[offset] {
			code.WriteString(edit)
		}
		previous = offset
	}
	code.Write(original[previous:])
	return os.WriteFile(f.where.Name(), code.Bytes(), 0o644)
}

func writeProbes(points []branch) error {
	var code strings.Builder
	code.WriteString("package branchprobe\n\nfunc Hit(id int) {\n\tswitch id {\n")
	// Native coverage starts each case counter at its return statement.
	firstReturn := strings.Count(code.String(), "\n") + 2
	for index := range points {
		points[index].ProbeLine = firstReturn + 2*index
		fmt.Fprintf(&code, "\tcase %d:\n\t\treturn\n", index+1)
	}
	code.WriteString("\t}\n}\n\nfunc Bool[T ~bool](yes, no int, value T) T {\n")
	code.WriteString("\tif value {\n\t\tHit(yes)\n\t} else {\n\t\tHit(no)\n\t}\n\treturn value\n}\n")
	if err := os.MkdirAll("internal", 0o755); err != nil {
		return err
	}
	if err := os.Mkdir("internal/branchprobe", 0o755); err != nil {
		return err
	}
	return os.WriteFile("internal/branchprobe/probes.go", []byte(code.String()), 0o644)
}
