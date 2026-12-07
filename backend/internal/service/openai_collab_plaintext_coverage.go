package service

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/liulixin-lex/xy2api/internal/domain/opaquestate"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// Coverage belongs to the admitted turn. A rewritten dispatch on any account
// satisfies the numerator once, even when a later retry cannot rewrite.
type collabPlaintextCoverage struct {
	rec      *opaquestate.Recorder
	planSkip opaquestate.PlaintextSkip
	applied  bool
}

// RecordOpenAICollabIngressClass joins the validated ingress inventory to the
// turn created at admission. It receives only the class, never the body.
func RecordOpenAICollabIngressClass(ctx context.Context, class opaquestate.PlaintextClass) {
	defer opaqueGuard()
	rec := opaquestate.FromContext(ctx)
	if rec == nil {
		return
	}
	entry := opaquestate.PlaintextEntry{Class: class}
	if class == opaquestate.PlaintextDeclared {
		entry.Skip = opaquestate.PlaintextSkipOther
		if r := openAICollabRequestFrom(ctx); r != nil {
			r.coverage = &collabPlaintextCoverage{rec: rec, planSkip: entry.Skip}
		}
	}
	rec.RecordPlaintextEntry(entry)
	resilience.CountCollabPlaintextEntry(rec.Platform(), entry)
}

func noteCollabPlanSkip(skip *opaquestate.PlaintextSkip, reason opaquestate.PlaintextSkip) {
	if skip != nil {
		*skip = reason
	}
}

func (p *collabPlaintextCoverage) route(c *gin.Context, a *Account, model string, transport OpenAIUpstreamTransport, passthrough, compact, bridge bool) {
	defer opaqueGuard()
	p.decision(openAICollaborationSkip(c, a, model, transport, passthrough, compact, bridge))
}

func (p *collabPlaintextCoverage) decision(skip opaquestate.PlaintextSkip) {
	defer opaqueGuard()
	if p.applied {
		return
	}
	if skip.IsZero() {
		skip = p.planSkip
	}
	p.rec.RecordPlaintextEntry(opaquestate.PlaintextEntry{Class: opaquestate.PlaintextDeclared, Skip: skip})
}

func (p *collabPlaintextCoverage) dispatched() {
	defer opaqueGuard()
	if p.applied {
		return
	}
	entry := opaquestate.PlaintextEntry{Class: opaquestate.PlaintextDeclared, Applied: true}
	p.rec.RecordPlaintextEntry(entry)
	resilience.CountCollabPlaintextEntry(p.rec.Platform(), entry)
	p.applied = true
}
