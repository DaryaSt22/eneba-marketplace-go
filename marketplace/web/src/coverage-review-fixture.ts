export function coverageReviewFixture(selected: boolean): string {
  if (selected) {
    return "selected";
  }
  return "available";
}
