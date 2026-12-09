package studio

import (
	"context"
	"errors"
	"fmt"
	"time"
)

func (s *Service) updateTaskStatus(id, status string) {
	if s.db != nil {
		_, _ = s.db.Exec("UPDATE generation_tasks SET status=$1 WHERE id=$2", status, id)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if t, ok := s.tasks[id]; ok {
		t.Status = status
		s.tasks[id] = t
	}
}

func (s *Service) finishTracedImage(ctx context.Context, tr *generationTrace, id, status string, images, modules []string, message string, leaseTokens ...string) {
	settlement := tr.start(ctx, "settlement", traceEvidence{Details: map[string]any{"taskStatus": status}}, nil)
	err := s.updateTaskResult(id, status, images, modules, message, leaseTokens...)
	switch {
	case errors.Is(err, errGenerationLeaseLost):
		settlement.finish(ctx, traceInterrupted, "worker_lease_lost", "当前 Worker 已失去任务租约，未执行结算", nil)
	case err != nil:
		settlement.finish(ctx, traceFailed, "settlement_failed", "积分结算未确认完成", nil)
	default:
		settlement.finish(ctx, traceSucceeded, "", "", nil)
		tr.finish(ctx, status, publicGenerationError(message), nil)
	}
}

func (s *Service) updateTaskResult(id, status string, images []string, modules []string, message string, leaseTokens ...string) error {
	if s.db != nil {
		// A database outage must never leave a successful task with an unrecorded debit.
		var err error
		for attempt := 0; attempt < 5; attempt++ {
			err = s.settleGeneration(id, status, images, modules, message, leaseTokens...)
			if err == nil || errors.Is(err, errGenerationLeaseLost) {
				return err
			}
			fmt.Printf("task %s settlement retry: %v\n", id, err)
			time.Sleep(time.Duration(attempt+1) * time.Second)
		}
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if t, ok := s.tasks[id]; ok {
		t.Status = status
		t.ResultImages = images
		t.ResultModules = modules
		t.ErrorMessage = message
		s.tasks[id] = t
	}
	return nil
}
