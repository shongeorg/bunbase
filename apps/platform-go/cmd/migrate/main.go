package main

import (
	"context"
	"log"
	"time"

	"github.com/joho/godotenv"

	"github.com/shongeorg/bunbase/apps/platform-go/internal/config"
	"github.com/shongeorg/bunbase/apps/platform-go/internal/database"
)

func main() {
	_ = godotenv.Load(".env", "../../.env", "../../../.env")
	cfg := config.Load()
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	db, err := database.Open(ctx, cfg.DatabaseURL, cfg.AppDatabaseURL)
	if err != nil {
		log.Fatalf("[migrate] open database: %v", err)
	}
	defer db.Close()

	applied, err := db.RunMigrations(ctx)
	if err != nil {
		log.Fatalf("[migrate] failed: %v", err)
	}
	if len(applied) == 0 {
		log.Printf("[migrate] schema up to date")
	} else {
		for _, name := range applied {
			log.Printf("[migrate] applied %s", name)
		}
	}

	accountID, workspaceID, created, err := db.SeedAdmin(ctx, cfg.SeedAdminEmail, cfg.SeedAdminPassword)
	if err != nil {
		log.Fatalf("[migrate] seed admin: %v", err)
	}
	if created {
		log.Printf("[migrate] seeded admin %s (%s) workspace=%s", cfg.SeedAdminEmail, accountID, workspaceID)
	} else {
		log.Printf("[migrate] admin %s ready (%s) workspace=%s", cfg.SeedAdminEmail, accountID, workspaceID)
	}
}
