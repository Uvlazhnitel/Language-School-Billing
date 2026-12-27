package backend

import (
	"context"

	"langschool/internal/app/teacherhours"
	"langschool/internal/auth"
)

func teacherHoursActor(ctx context.Context) (teacherhours.Actor, error) {
	actor := actorFromContext(ctx)
	if actor == nil || actor.Role != auth.RoleAdmin {
		return teacherhours.Actor{}, auth.ErrForbidden
	}
	return teacherhours.Actor{ID: actor.ID, Name: actor.Username}, nil
}
func (s *Service) ListTeacherHours(ctx context.Context, year, month int) (teacherhours.MonthlyList, error) {
	if _, err := teacherHoursActor(ctx); err != nil {
		return teacherhours.MonthlyList{}, err
	}
	return teacherhours.New(s.rt.DB.Ent).List(ctx, year, month)
}
func (s *Service) ReviewTeacherHours(ctx context.Context, id, year, month int, req teacherhours.Request) (teacherhours.Review, error) {
	if _, err := teacherHoursActor(ctx); err != nil {
		return teacherhours.Review{}, err
	}
	return teacherhours.New(s.rt.DB.Ent).Review(ctx, id, year, month, req)
}
func (s *Service) ConfirmTeacherHours(ctx context.Context, id, year, month int, req teacherhours.ConfirmRequest) (teacherhours.MonthlyTeacher, error) {
	actor, err := teacherHoursActor(ctx)
	if err != nil {
		return teacherhours.MonthlyTeacher{}, err
	}
	return teacherhours.New(s.rt.DB.Ent).Confirm(ctx, id, year, month, req, actor)
}
func (s *Service) ReopenTeacherHours(ctx context.Context, id, year, month int, req teacherhours.ReopenRequest) (teacherhours.MonthlyTeacher, error) {
	actor, err := teacherHoursActor(ctx)
	if err != nil {
		return teacherhours.MonthlyTeacher{}, err
	}
	return teacherhours.New(s.rt.DB.Ent).Reopen(ctx, id, year, month, req, actor)
}
func (s *Service) UpdateTeacherRate(ctx context.Context, id int, rate, expected int64) (int64, error) {
	actor, err := teacherHoursActor(ctx)
	if err != nil {
		return 0, err
	}
	return teacherhours.New(s.rt.DB.Ent).UpdateRate(ctx, id, rate, expected, actor)
}
