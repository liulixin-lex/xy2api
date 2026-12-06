//go:build unit

package service

import "context"

func (s *OpenAIGatewayService) deleteStickySessionAccountID(ctx context.Context, groupID *int64, sessionHash string) error {
	if preservePendingOpenAIStickyBinding(ctx, groupID, sessionHash) {
		return nil
	}
	if s.qualityOwnsSticky(ctx, groupID, sessionHash) {
		return nil
	}
	if s == nil || s.cache == nil {
		return nil
	}
	primaryKey := s.openAISessionCacheKey(sessionHash)
	if primaryKey == "" {
		return nil
	}

	if b := collabBindingFor(ctx, groupID, sessionHash); b != nil {
		return b.deleteOwner(ctx, 0)
	}
	return s.removeObservedSticky(ctx, s.stickyRead(ctx, groupID, sessionHash), 0)
}
