package service

import (
	"context"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

type openAIHTTPParentContextKey struct{}
type openAIHTTPParentRefreshContextKey struct{}

const openAIHTTPParentAliasContextKey = "xy_authorized_parent_alias"

type openAIHTTPParentAlias struct {
	from, to string
	account  int64
}

// WithOpenAIHTTPParentContext accepts only a parent obtained from the trusted
// store after authentication. No public header or request field creates it.
func WithOpenAIHTTPParentContext(ctx context.Context, parent *OpenAIHTTPParent) context.Context {
	return context.WithValue(ctx, openAIHTTPParentContextKey{}, parent)
}

// WithRecheckedOpenAIHTTPParent keeps authenticated identity separate from the
// request body and re-reads its binding after queueing, at the final HTTP build.
func (s *OpenAIGatewayService) WithRecheckedOpenAIHTTPParent(ctx context.Context, owner OpenAIHTTPParentOwner, id string, parent *OpenAIHTTPParent) context.Context {
	ctx = WithOpenAIHTTPParentContext(ctx, parent)
	return context.WithValue(ctx, openAIHTTPParentRefreshContextKey{}, func(check context.Context) (*OpenAIHTTPParent, error) {
		return s.ResolveOpenAIHTTPParent(check, owner, id)
	})
}

func openAIHTTPParentFromContext(ctx context.Context) *OpenAIHTTPParent {
	if ctx == nil {
		return nil
	}
	parent, _ := ctx.Value(openAIHTTPParentContextKey{}).(*OpenAIHTTPParent)
	return parent
}

// OpenAIHTTPParentRouteForAccount binds the product, mapped model and server
// configuration to the final HTTP route. It does not enable a state writer.
func OpenAIHTTPParentRouteForAccount(account *Account, mappedModel string) OpenAIHTTPParentRoute {
	if account == nil {
		return OpenAIHTTPParentRoute{}
	}
	return OpenAIHTTPParentRoute{
		Account: account.ID, Product: account.Platform + ":" + account.Type,
		MappedModel: strings.TrimSpace(mappedModel), Generation: capabilityFingerprint(account),
		Transport: OpenAIUpstreamTransportHTTPSSE,
	}
}

func validateOpenAIHTTPParentRoute(ctx context.Context, c *gin.Context, account *Account, body []byte, finalModel ...string) error {
	parent := openAIHTTPParentFromContext(ctx)
	if parent == nil {
		return nil
	}
	_, model := resolveOpenAIForwardMappedModels(account, gjson.GetBytes(body, "model").String(), isOpenAIResponsesCompactPath(c))
	if len(finalModel) > 0 {
		model = finalModel[0]
		pointer := strings.TrimSpace(gjson.GetBytes(body, "previous_response_id").String())
		if pointer == "" {
			failure := NewHTTPContinuationUnsupportedError()
			WriteHTTPContinuationError(c, nil, failure)
			return failure
		}
		if pointer != parent.record.ID {
			var value any
			if c != nil {
				value, _ = c.Get(openAIHTTPParentAliasContextKey)
			}
			alias, ok := value.(openAIHTTPParentAlias)
			if !ok || account == nil || alias.account != account.ID || alias.from != parent.record.ID || alias.to != pointer {
				failure := NewHTTPContinuationOwnerMismatchError()
				WriteHTTPContinuationError(c, nil, failure)
				return failure
			}
		}
	}
	if !parent.MatchRoute(OpenAIHTTPParentRouteForAccount(account, model)) {
		err := NewHTTPContinuationOwnerMismatchError()
		WriteHTTPContinuationError(c, nil, err)
		return err
	}
	return nil
}

func authorizedHTTPParentKeepsNamespaces(ctx context.Context, account *Account, body []byte) bool {
	parent := openAIHTTPParentFromContext(ctx)
	if parent == nil || account == nil || !account.IsOpenAIApiKey() {
		return false
	}
	_, model := resolveOpenAIForwardMappedModels(account, gjson.GetBytes(body, "model").String(), false)
	return parent.KeepsNamespace(OpenAIHTTPParentRouteForAccount(account, model))
}
