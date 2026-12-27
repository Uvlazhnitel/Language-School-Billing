package schema

import (
	"time"

	"entgo.io/ent"
	"entgo.io/ent/schema/field"
	"entgo.io/ent/schema/index"
)

// TeacherMonthHours retains the latest confirmed calculation and its review
// decisions. Reopening retains the snapshot until a replacement is confirmed.
type TeacherMonthHours struct{ ent.Schema }

func (TeacherMonthHours) Mixin() []ent.Mixin { return []ent.Mixin{VersionMixin{}} }

func (TeacherMonthHours) Fields() []ent.Field {
	return []ent.Field{
		field.Int("teacher_id").Positive().Immutable(),
		field.Int("year").Immutable(),
		field.Int("month").Immutable(),
		field.Enum("status").Values("confirmed", "reopened").Default("confirmed"),
		field.Int64("group_quarters").NonNegative(),
		field.Int64("individual_quarters").NonNegative(),
		field.Int64("total_quarters").NonNegative(),
		field.Int64("hourly_rate_cents").NonNegative(),
		field.Int64("compensation_cents").NonNegative(),
		field.Text("source_ids_json"),
		field.Text("available_ids_json"),
		field.Text("decisions_json"),
		field.Text("course_totals_json"),
		field.String("snapshot_hash").NotEmpty(),
		field.Time("confirmed_at").Default(time.Now),
		field.Int("confirmed_by").Positive(),
	}
}
func (TeacherMonthHours) Indexes() []ent.Index {
	return []ent.Index{index.Fields("teacher_id", "year", "month").Unique()}
}
