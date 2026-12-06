package catalog

import (
	"context"
	"database/sql"
)

// HomepageBanner holds the content and destination of the active homepage campaign.
type HomepageBanner struct {
	Headline string `json:"headline"`
	Body     string `json:"body"`
	ImageURL string `json:"imageUrl"`
	CTALabel string `json:"ctaLabel"`
	CTAHref  string `json:"ctaHref"`
}

// GetHomepageBanner returns sql.ErrNoRows when there is no active campaign.
func GetHomepageBanner(ctx context.Context, database *sql.DB) (HomepageBanner, error) {
	var banner HomepageBanner
	err := database.QueryRowContext(ctx, `
		SELECT headline, body, image_url, cta_label, cta_href
		FROM campaigns
		WHERE active
	`).Scan(&banner.Headline, &banner.Body, &banner.ImageURL, &banner.CTALabel, &banner.CTAHref)
	return banner, err
}
