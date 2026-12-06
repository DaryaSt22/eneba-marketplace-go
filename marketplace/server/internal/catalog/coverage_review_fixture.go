package catalog

func coverageReviewFixture(selected bool) string {
	if selected {
		return "selected"
	}
	return "available"
}
