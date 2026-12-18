// Package migrations embeds the PostgreSQL migrations shared with the Bun backend.
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
