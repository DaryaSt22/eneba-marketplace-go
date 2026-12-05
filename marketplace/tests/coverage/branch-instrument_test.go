package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

func TestInstrumentModuleRecordsOnlyExecutedEdges(t *testing.T) {
	t.Chdir(t.TempDir())
	writeFixture(t, "go.mod", "module marketplace\n\ngo 1.27.0\n")
	writeFixture(t, "flow.go", `package flow

type flag bool
const fixed = false && true

func decision(left flag, values []int, value any) int {
	score := 0
	if fixed {
		score += 100
	}
	if left && failIfCalled() {
		score += 100
	}
	switch len(values) {
	case 1:
		score += 100
	}
	switch value.(type) {
	case int:
		score += 100
	default:
		score++
	}
	select {
	case <-make(chan int):
		score += 100
	default:
		score++
	}
	for i := 0; i < 1; i++ {
		score++
	}
	for _, n := range values {
		if n == 0 {
			break
		}
		score += n
	}
	return score
}

func failIfCalled() flag { panic("short circuit failed") }
`)
	writeFixture(t, "flow_test.go", `package flow

import "testing"

func TestDecision(t *testing.T) {
	if got := decision(false, []int{0, 9}, "text"); got != 3 {
		t.Fatalf("score = %d, want 3", got)
	}
}
`)

	if err := instrumentModule("manifest.json"); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("go", "test", "-covermode=atomic", "-coverpkg=./...", "-coverprofile=profile.out", "./...")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("instrumented fixture: %v\n%s", err, out)
	}

	var points []branch
	if err := json.Unmarshal(readFixture(t, "manifest.json"), &points); err != nil {
		t.Fatal(err)
	}
	// The first if is constant. The broken range never takes the exhausted edge.
	want := map[string][]bool{
		"if true":               {false, true},
		"if false":              {true, false},
		"&& left operand true":  {false},
		"&& left operand false": {true},
		"switch case":           {false},
		"switch no match":       {true},
		"type switch case":      {false},
		"type switch default":   {true},
		"select case":           {false},
		"select default":        {true},
		"for true":              {true},
		"for false":             {true},
		"range next":            {true},
		"range exhausted":       {false},
	}
	hits := fixtureHits(t)
	for _, point := range points {
		if point.File != "flow.go" {
			t.Errorf("unexpected probe source %s", point.File)
		}
		expected := want[point.Outcome]
		if len(expected) == 0 {
			t.Fatalf("unexpected probe %+v", point)
		}
		hit, ok := hits[point.ProbeLine]
		if !ok || (hit > 0) != expected[0] {
			t.Errorf("probe %+v count = %d, present = %t; want exercised = %t", point, hit, ok, expected[0])
		}
		want[point.Outcome] = expected[1:]
	}
	for name, remaining := range want {
		if len(remaining) != 0 {
			t.Errorf("missing %d %q probes", len(remaining), name)
		}
	}
}

func fixtureHits(t *testing.T) map[int]int {
	t.Helper()
	hits := make(map[int]int)
	pattern := regexp.MustCompile(`^marketplace/internal/branchprobe/probes\.go:(\d+)\.\d+,\d+\.\d+ \d+ (\d+)$`)
	for line := range strings.SplitSeq(string(readFixture(t, "profile.out")), "\n") {
		if fields := pattern.FindStringSubmatch(line); fields != nil {
			location, err := strconv.Atoi(fields[1])
			if err != nil {
				t.Fatal(err)
			}
			count, err := strconv.Atoi(fields[2])
			if err != nil {
				t.Fatal(err)
			}
			hits[location] += count
		}
	}
	return hits
}

func writeFixture(t *testing.T, path, source string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(source), 0o644); err != nil {
		t.Fatal(err)
	}
}

func readFixture(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
