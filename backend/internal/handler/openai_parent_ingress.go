package handler

import (
	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/service"
)

// Both public Responses and Responses-shaped Chat requests use the same
// authenticated parent binding. Request text cannot supply owner or affinity.
func (h *OpenAIGatewayHandler) resolveAndBindHTTPParent(c *gin.Context, key *service.APIKey, userID int64, id string) (*service.OpenAIHTTPParent, error) {
	groupID := int64(0)
	if key.GroupID != nil {
		groupID = *key.GroupID
	}
	owner := service.OpenAIHTTPParentOwner{Group: groupID, User: userID, Key: key.ID}
	parent, err := h.gatewayService.ResolveOpenAIHTTPParent(c.Request.Context(), owner, id)
	if err != nil || parent == nil {
		return nil, err
	}
	c.Request = c.Request.WithContext(h.gatewayService.WithRecheckedOpenAIHTTPParent(c.Request.Context(), owner, id, parent))
	service.SetOpenAIHTTPResponseOwner(c, userID, key.ID)
	return parent, nil
}
