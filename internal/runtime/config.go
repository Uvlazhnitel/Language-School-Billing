package runtime

import (
	"log"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"langschool/internal/paths"
)

const (
	DefaultServerBaseDir = "/var/lib/langschool"
	AppDirName           = "StudentDesk"
	LegacyAppDirName     = "LangSchool"
)

type Config struct {
	BaseDir          string
	DataDir          string
	BackupsDir       string
	InvoicesDir      string
	ExportsDir       string
	FontsDir         string
	SMTPHost         string
	SMTPPort         string
	SMTPUsername     string
	SMTPPassword     string
	SMTPFromEmail    string
	SMTPFromName     string
	BaseURL          string
	AdminUsername    string
	AdminPassword    string
	SessionSecret    string
	JournalAIEnabled bool
	JournalAIModel   string
	OpenAIAPIKey     string `json:"-"`
}

func LoadConfig(_ string) Config {
	base := defaultServerBaseDir()
	journalAIEnabled, _ := strconv.ParseBool(strings.TrimSpace(os.Getenv("JOURNAL_AI_ENABLED")))
	cfg := Config{
		BaseDir:          base,
		DataDir:          envOrDefault("APP_DATA_DIR", filepath.Join(base, "data")),
		BackupsDir:       envOrDefault("BACKUPS_DIR", filepath.Join(base, "backups")),
		InvoicesDir:      envOrDefault("INVOICES_DIR", filepath.Join(base, "invoices")),
		ExportsDir:       filepath.Join(base, "exports"),
		FontsDir:         strings.TrimSpace(os.Getenv("LS_FONTS_DIR")),
		SMTPHost:         strings.TrimSpace(os.Getenv("SMTP_HOST")),
		SMTPPort:         strings.TrimSpace(os.Getenv("SMTP_PORT")),
		SMTPUsername:     strings.TrimSpace(os.Getenv("SMTP_USERNAME")),
		SMTPPassword:     strings.TrimSpace(os.Getenv("SMTP_PASSWORD")),
		SMTPFromEmail:    strings.TrimSpace(os.Getenv("SMTP_FROM_EMAIL")),
		SMTPFromName:     strings.TrimSpace(os.Getenv("SMTP_FROM_NAME")),
		BaseURL:          strings.TrimSpace(os.Getenv("APP_BASE_URL")),
		AdminUsername:    firstNonEmpty(os.Getenv("ADMIN_USERNAME"), os.Getenv("ADMIN_EMAIL")),
		AdminPassword:    strings.TrimSpace(os.Getenv("ADMIN_PASSWORD")),
		SessionSecret:    strings.TrimSpace(os.Getenv("SESSION_SECRET")),
		JournalAIEnabled: journalAIEnabled,
		JournalAIModel:   strings.TrimSpace(os.Getenv("JOURNAL_AI_MODEL")),
		OpenAIAPIKey:     strings.TrimSpace(os.Getenv("OPENAI_API_KEY")),
	}
	return cfg
}

func defaultServerBaseDir() string {
	return envOrDefault("APP_BASE_DIR", DefaultServerBaseDir)
}

func ResolveAppBaseDir(home string) string {
	base := filepath.Join(home, AppDirName)
	legacyBase := filepath.Join(home, LegacyAppDirName)

	if info, err := os.Stat(base); err == nil && info.IsDir() {
		return base
	}

	if info, err := os.Stat(legacyBase); err == nil && info.IsDir() {
		if err := os.Rename(legacyBase, base); err == nil {
			log.Printf("Migrated app data directory from %s to %s", legacyBase, base)
			return base
		}
		log.Printf("Using legacy app data directory %s because migration to %s failed", legacyBase, base)
		return legacyBase
	}

	return base
}

func UserHome() string {
	if h, err := os.UserHomeDir(); err == nil {
		return h
	}
	return "."
}

func ResolveDirs(cfg Config) (paths.Dirs, error) {
	dirs := paths.Dirs{
		Base:     cfg.BaseDir,
		Data:     cfg.DataDir,
		Backups:  cfg.BackupsDir,
		Invoices: cfg.InvoicesDir,
		Exports:  cfg.ExportsDir,
	}

	return paths.EnsureLayout(dirs)
}

func envOrDefault(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			return trimmed
		}
	}
	return ""
}
