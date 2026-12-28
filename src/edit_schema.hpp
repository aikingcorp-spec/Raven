#pragma once
// Kept in sync with schemas/edit-v1.json by tests/motion.py.
constexpr const char* raven_edit_schema=R"RAVEN({
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "urn:raven:edit:v1",
  "title": "Raven native edit plan",
  "type": "object",
  "required": [
    "schema",
    "fps",
    "clips"
  ],
  "additionalProperties": false,
  "properties": {
    "schema": {
      "const": "raven.edit/v1"
    },
    "fps": {
      "type": "number",
      "exclusiveMinimum": 0,
      "maximum": 240
    },
    "audio": {
      "enum": ["mute", "source"],
      "default": "mute",
      "description": "source requires covered AAC-LC mono/stereo 44100 or 48000 Hz on all selected clips, with a sample-linear crossfade during picture overlap"
    },
    "clips": {
      "type": "array",
      "minItems": 1,
      "maxItems": 512,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": [
          "source",
          "in",
          "out"
        ],
        "properties": {
          "source": {
            "type": "string",
            "minLength": 1
          },
          "in": {
            "type": "integer",
            "minimum": 0,
            "maximum": 1000000
          },
          "out": {
            "type": "integer",
            "minimum": 1,
            "maximum": 1000000
          },
          "transition": {
            "type": "object",
            "additionalProperties": false,
            "required": [
              "type",
              "frames"
            ],
            "properties": {
              "type": {
                "enum": [
                  "dissolve",
                  "wipe-ltr",
                  "wipe-rtl",
                  "wipe-ttb",
                  "wipe-btt"
                ]
              },
              "frames": {
                "type": "integer",
                "minimum": 1,
                "maximum": 240
              },
              "ease": {
                "enum": [
                  "linear",
                  "smoothstep"
                ]
              }
            },
            "description": "Outgoing tail overlaps the first N source frames of this incoming clip, reducing output by N frames."
          }
        }
      }
    },
    "layers": {
      "type": "array",
      "maxItems": 64,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "oneOf": [
          {
            "required": [
              "track"
            ]
          },
          {
            "required": [
              "segments"
            ]
          }
        ],
        "properties": {
          "asset": {
            "type": "string",
            "minLength": 1
          },
          "track": {
            "type": "string",
            "minLength": 1
          },
          "segments": {
            "$ref": "#/$defs/segments"
          },
          "sampling": {
            "enum": [
              "nearest",
              "quality"
            ],
            "description": "Default nearest; quality uses area minification, bilinear enlargement and premultiplied alpha."
          },
          "restore": {
            "const": "plate",
            "description": "Restore pixels from the CURRENT, post-transition plate before overlay layers. Requires a supplied matte."
          },
          "matte": {
            "type": "string",
            "minLength": 1,
            "description": "Artwork alpha, not RGB luminance; opaque artwork restores a rectangle. Matte follows the supplied track or inline segments."
          }
        },
        "allOf": [
          {
            "oneOf": [
              {
                "required": [
                  "asset"
                ],
                "not": {
                  "anyOf": [
                    {
                      "required": [
                        "restore"
                      ]
                    },
                    {
                      "required": [
                        "matte"
                      ]
                    }
                  ]
                }
              },
              {
                "required": [
                  "restore",
                  "matte"
                ],
                "not": {
                  "required": [
                    "asset"
                  ]
                }
              }
            ]
          }
        ]
      }
    }
  },
  "$defs": {
    "segments": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "keys"
        ],
        "properties": {
          "keys": {
            "type": "array",
            "minItems": 1,
            "items": {
              "type": "object",
              "required": [
                "frame",
                "box"
              ],
              "properties": {
                "frame": {
                  "type": "integer",
                  "minimum": 0,
                  "maximum": 999999
                },
                "box": {
                  "type": "array",
                  "minItems": 4,
                  "maxItems": 4,
                  "prefixItems": [
                    {
                      "type": "number",
                      "minimum": -4,
                      "maximum": 4
                    },
                    {
                      "type": "number",
                      "minimum": -4,
                      "maximum": 4
                    },
                    {
                      "type": "number",
                      "exclusiveMinimum": 0,
                      "maximum": 4
                    },
                    {
                      "type": "number",
                      "exclusiveMinimum": 0,
                      "maximum": 4
                    }
                  ],
                  "items": false
                },
                "angle": {"type":"number","minimum":-36000,"maximum":36000,"default":0,"description":"Continuous clockwise degrees in output pixel space; use 350 to 370 for a positive 20-degree turn."},
                "anchor": {"type":"array","minItems":2,"maxItems":2,"items":{"type":"number","minimum":0,"maximum":1},"default":[0.5,0.5],"description":"Pivot in normalized unrotated layer coordinates."},
                "opacity": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 1
                },
                "ease": {
                  "enum": [
                    "linear",
                    "smoothstep",
                    "hold"
                  ]
                },
                "confidence": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 1
                },
                "evidence": {
                  "type": "object",
                  "description": "Non-rendering per-observation diagnostics; not ground-truth accuracy."
                }
              },
              "additionalProperties": false
            }
          }
        },
        "additionalProperties": false
      }
    }
  }
}
)RAVEN";
