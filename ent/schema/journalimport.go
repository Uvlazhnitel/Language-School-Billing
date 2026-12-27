package schema

import (
	"time"

	"entgo.io/ent"
	"entgo.io/ent/schema/field"
	"entgo.io/ent/schema/index"
)

// JournalImport retains immutable reviewed plans and their durable apply results.
// Source files themselves are not stored.
type JournalImport struct{ ent.Schema }

func (JournalImport) Fields() []ent.Field {
	return []ent.Field{
		field.String("import_id").NotEmpty().Unique().Immutable(),
		field.Int("teacher_id").Positive().Immutable(),
		field.Int("year").Immutable(),
		field.Int("month").Immutable(),
		field.String("source_type").Default("xlsx").Immutable(),
		field.String("source_filename").Immutable(),
		field.String("source_sha256").NotEmpty().Immutable(),
		field.String("outcome_hash").NotEmpty().Immutable(),
		field.String("snapshot_hash").NotEmpty().Immutable(),
		field.Enum("status").Values("prepared", "applied").Default("prepared"),
		field.Text("plan_json").Immutable(),
		field.Text("result_json").Default(""),
		field.Int("prepared_by").Positive().Immutable(),
		field.Int("applied_by").Optional().Nillable(),
		field.Time("created_at").Default(time.Now).Immutable(),
		field.Time("applied_at").Optional().Nillable(),
	}
}

func (JournalImport) Indexes() []ent.Index {
	return []ent.Index{
		index.Fields("teacher_id", "year", "month", "source_sha256", "status"),
	}
}
