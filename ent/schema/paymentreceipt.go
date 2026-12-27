package schema

import (
	"time"

	"entgo.io/ent"
	"entgo.io/ent/schema/edge"
	"entgo.io/ent/schema/field"
	"entgo.io/ent/schema/index"
)

// PaymentReceipt records the original amount received before it is allocated.
type PaymentReceipt struct{ ent.Schema }

func (PaymentReceipt) Fields() []ent.Field {
	return []ent.Field{
		field.Int("student_id").Immutable(),
		field.Int64("amount_cents").Positive().Immutable(),
		field.Time("paid_at").Immutable(),
		field.Enum("method").Values("cash", "bank").Immutable(),
		field.String("note").Default("").Immutable(),
		field.Time("created_at").Default(time.Now).Immutable(),
	}
}

func (PaymentReceipt) Edges() []ent.Edge {
	return []ent.Edge{
		edge.To("student", Student.Type).Unique().Required().Immutable().Field("student_id"),
		edge.To("allocations", Payment.Type),
	}
}

func (PaymentReceipt) Indexes() []ent.Index {
	return []ent.Index{
		index.Fields("student_id", "paid_at"),
		index.Fields("paid_at"),
	}
}
