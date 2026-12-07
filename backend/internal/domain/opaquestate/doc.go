// Package opaquestate is the shared vocabulary for observing how the gateway
// handles opaque upstream state: encrypted reasoning, compaction checkpoints,
// Claude thinking signatures, Gemini thought signatures and similar values
// that vendors issue and require back byte for byte.
//
// It has three parts:
//
//   - enumerations (enum.go, values.go): every field name, event name, action
//     code, locator source, delivery state and shadow counter the observation
//     record can carry;
//   - a Recorder (recorder.go, record.go, conversion.go) that collects one
//     bounded record per logical turn (an HTTP request or a WebSocket turn)
//     and exports it as JSON. Gateway code pins the turn's recorder and
//     tenant digester to the turn's contexts (resilience.WithOpaqueTurn,
//     which implements Binding) and reads them anywhere with FromContext and
//     DigesterFromContext;
//   - safe projections (digest.go, project.go, templates.go, locator.go) that
//     turn upstream error bodies and internal text into allow-listed fields,
//     fixed reasons, lengths and tenant-scoped digests, and keep parsed
//     positions apart from positions verified against the dispatch body.
//
// The package has no I/O and depends only on the standard library, so every
// rule is unit tested in isolation and any layer (resilience, service,
// handler, repository) can import it without a cycle.
//
// Safety contract. Nothing recorded here may contain a raw upstream item ID,
// ciphertext, signature, request or response body, or any other free text.
// The API enforces this structurally rather than by convention: every
// enumerated type wraps an unexported field and has its own underlying type,
// so code outside this package can only use the values declared for that
// type; a conversion's field is a registered template and its indices are
// validated numbers; identifiers enter a record only as purpose-specific
// digests (CredentialDigest, UpstreamRequestDigest) or as item digests a
// verification function computes itself with the turn's tenant digester; a
// rejection's position only comes from verification against the dispatch
// body it was sent in, and is bound to that dispatch; learned=true only comes
// with NegativeEvidence (VerifyNamedID); everything else is a number or a
// boolean. Functions that accept upstream
// text (Project*, Parse*, ConversionFromNotice) never echo it: they return a
// registered value, a fixed reason, a length or a digest.
package opaquestate
