package opaquestate

// MarkerFamily identifies known marker text without storing any of that text.
type MarkerFamily struct {
	_ tag[MarkerFamily]
	enum
}

var (
	MarkerFamilyGatewayM3 = MarkerFamily{enum: enum{"gateway_m3"}}
	MarkerFamilyRanxi     = MarkerFamily{enum: enum{"ranxi"}}
	MarkerFamilyRitelDevs = MarkerFamily{enum: enum{"riteldevs"}}
	MarkerFamilyCPABPS    = MarkerFamily{enum: enum{"cpa_bps"}}
)
