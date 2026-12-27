package journalimport

import "encoding/json"

const PhotoSourceType = "photo"
const MaxPhotoLessonColumns = 40

// PhotoSource carries reviewed source provenance with a durable import plan.
// Evidence is structured recognition and manual review data, never image bytes.
type PhotoSource struct {
	RecognitionID string          `json:"recognitionId"`
	Revision      int             `json:"revision"`
	Images        []PhotoImage    `json:"images"`
	Usage         AIUsage         `json:"usage"`
	ExcludedRows  int             `json:"excludedRows,omitempty"`
	ExcludedItems int             `json:"excludedItems,omitempty"`
	Evidence      json.RawMessage `json:"evidence"`
}

type PhotoImage struct {
	Fingerprint     string `json:"fingerprint"`
	Filename        string `json:"filename"`
	Included        bool   `json:"included"`
	ExclusionReason string `json:"exclusionReason,omitempty"`
}

type AIUsage struct {
	Model        string `json:"model"`
	Requests     int    `json:"requests"`
	InputTokens  int64  `json:"inputTokens"`
	OutputTokens int64  `json:"outputTokens"`
}
