package opaquestate

import "context"

// The writers here follow the recorder's seal like every other write: after
// the turn's export they are dropped and counted (WritesAfterSeal).

// RecordPlatform stores the ingress platform the census was taken for (the
// authenticated group's platform). A later call replaces it.
func (r *Recorder) RecordPlatform(p Platform) {
	if p.IsZero() || !r.open() {
		return
	}
	defer r.mu.Unlock()
	if !platforms.valid(p) {
		r.noteInvalid()
		return
	}
	r.platform = p
}

// RecordChainSession stores the tenant digest of the turn's session key.
// Whether the key is session evidence is not the caller's to say: the
// record derives it from its own session source when it is read (only an
// explicit header is evidence, SessionSource.Trusted). It records nothing
// without a usable tenant digester or session: the chain is then unknown,
// never linked across tenants.
func (r *Recorder) RecordChainSession(t TenantDigester, session string) {
	if r == nil || session == "" {
		return
	}
	d := t.Sum(DomainChainSession, StringPart(session))
	if d.IsZero() || !r.open() {
		return
	}
	r.chain.Session = d
	r.mu.Unlock()
}

// SessionSource returns the session source recorded (zero when none).
func (r *Recorder) SessionSource() SessionSource {
	if r == nil {
		return SessionSource{}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.session
}

// RecordChainBody stores the tenant digest of the inbound body's
// fingerprint (FingerprintBody). Nothing is recorded without a usable tenant
// digester or fingerprint.
func (r *Recorder) RecordChainBody(t TenantDigester, f BodyFingerprint) {
	if r == nil || f.IsZero() {
		return
	}
	d := t.Sum(DomainChainBody, BytesPart(f.sum[:]))
	if d.IsZero() || !r.open() {
		return
	}
	r.chain.Body = d
	r.mu.Unlock()
}

// Platform returns the ingress platform recorded (zero when none).
func (r *Recorder) Platform() Platform {
	if r == nil {
		return Platform{}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.platform
}

// Census returns the turn's inbound census and whether one was recorded.
func (r *Recorder) Census() (Census, bool) {
	if r == nil {
		return Census{}, false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.census == nil {
		return Census{}, false
	}
	return *r.census, true
}

// Len returns the length of the dispatch body (0 when unusable).
func (d DispatchBody) Len() int { return len(d.body) }

// BindingMasked reports whether ctx masks every outer binding (WithBinding
// with nil): code that would otherwise find a turn another way (a WebSocket
// frame on a connection context) must record nothing.
func BindingMasked(ctx context.Context) bool {
	if ctx == nil {
		return false
	}
	_, masked := ctx.Value(bindingKey{}).(noBinding)
	return masked
}
