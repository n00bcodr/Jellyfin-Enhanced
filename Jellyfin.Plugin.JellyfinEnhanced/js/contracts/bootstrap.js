(() => {
"use strict";
(() => {
  // client/src/contracts/schema.ts
  var bootstrapSchema = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$ref": "#/$defs/BootstrapResponse",
    "$defs": {
      "BootstrapComponentGroup": {
        "type": "object",
        "properties": {
          "after": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "id": {
            "type": "string"
          },
          "modules": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "required": [
          "id",
          "modules"
        ],
        "additionalProperties": false
      },
      "BootstrapLive": {
        "type": "object",
        "properties": {
          "Answers": {
            "type": "string"
          },
          "Kept": {
            "type": "string"
          },
          "Stamp": {
            "type": "string"
          }
        },
        "required": [
          "Answers",
          "Kept",
          "Stamp"
        ],
        "additionalProperties": false
      },
      "SpoilerBlurCollectionEntry": {
        "type": "object",
        "properties": {
          "CollectionId": {
            "type": "string"
          },
          "CollectionName": {
            "type": "string"
          },
          "EnabledAt": {
            "type": "string"
          }
        },
        "required": [
          "CollectionId",
          "CollectionName",
          "EnabledAt"
        ],
        "additionalProperties": false
      },
      "SpoilerBlurMovieEntry": {
        "type": "object",
        "properties": {
          "EnabledAt": {
            "type": "string"
          },
          "MovieId": {
            "type": "string"
          },
          "MovieName": {
            "type": "string"
          }
        },
        "required": [
          "EnabledAt",
          "MovieId",
          "MovieName"
        ],
        "additionalProperties": false
      },
      "SpoilerBlurPendingEntry": {
        "type": "object",
        "properties": {
          "DisplayName": {
            "type": "string"
          },
          "MediaType": {
            "type": "string"
          },
          "RequestedAt": {
            "type": "string"
          },
          "TmdbId": {
            "type": "string"
          }
        },
        "required": [
          "DisplayName",
          "MediaType",
          "RequestedAt",
          "TmdbId"
        ],
        "additionalProperties": false
      },
      "SpoilerBlurUserPrefs": {
        "type": "object",
        "properties": {
          "AutoEnableOnFirstPlay": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "Enabled": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideAirDate": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideCast": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideChapterNames": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideEpisodeDescriptions": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideEpisodeThumbnails": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideRatings": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideReviews": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideSeasonPosters": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideSeriesDescriptions": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideTaglines": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideTags": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "HideTrickplay": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ReplaceEpisodeTitles": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "SkipDisableConfirm": {
            "type": "boolean"
          },
          "UseAdvancedCategories": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "AutoEnableOnFirstPlay",
          "Enabled",
          "HideAirDate",
          "HideCast",
          "HideChapterNames",
          "HideEpisodeDescriptions",
          "HideEpisodeThumbnails",
          "HideRatings",
          "HideReviews",
          "HideSeasonPosters",
          "HideSeriesDescriptions",
          "HideTaglines",
          "HideTags",
          "HideTrickplay",
          "ReplaceEpisodeTitles",
          "SkipDisableConfirm",
          "UseAdvancedCategories"
        ],
        "additionalProperties": false
      },
      "SpoilerBlurSeriesEntry": {
        "type": "object",
        "properties": {
          "EnabledAt": {
            "type": "string"
          },
          "SeriesId": {
            "type": "string"
          },
          "SeriesName": {
            "type": "string"
          }
        },
        "required": [
          "EnabledAt",
          "SeriesId",
          "SeriesName"
        ],
        "additionalProperties": false
      },
      "UserSpoilerBlur": {
        "type": "object",
        "properties": {
          "Collections": {
            "type": "object",
            "additionalProperties": {
              "$ref": "#/$defs/SpoilerBlurCollectionEntry"
            }
          },
          "Movies": {
            "type": "object",
            "additionalProperties": {
              "$ref": "#/$defs/SpoilerBlurMovieEntry"
            }
          },
          "PendingTmdb": {
            "type": "object",
            "additionalProperties": {
              "$ref": "#/$defs/SpoilerBlurPendingEntry"
            }
          },
          "Prefs": {
            "$ref": "#/$defs/SpoilerBlurUserPrefs"
          },
          "Series": {
            "type": "object",
            "additionalProperties": {
              "$ref": "#/$defs/SpoilerBlurSeriesEntry"
            }
          },
          "StartAnew": {
            "type": "boolean"
          }
        },
        "required": [
          "Collections",
          "Movies",
          "PendingTmdb",
          "Prefs",
          "Series"
        ],
        "additionalProperties": false
      },
      "BootstrapPrefetched": {
        "type": "object",
        "properties": {
          "ActiveStreamSessions": {
            "anyOf": [
              {
                "type": "array",
                "items": true
              },
              {
                "type": "null"
              }
            ]
          },
          "SeerrStatus": true,
          "SeerrUserStatus": true,
          "SpoilerBlurSeries": {
            "anyOf": [
              {
                "$ref": "#/$defs/UserSpoilerBlur"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagStripRevision": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "ActiveStreamSessions",
          "SeerrStatus",
          "SeerrUserStatus",
          "SpoilerBlurSeries",
          "TagStripRevision"
        ],
        "additionalProperties": false
      },
      "BootstrapCustomTagSource": {
        "type": "object",
        "properties": {
          "Id": {
            "type": "string"
          },
          "Match": {
            "type": "string"
          },
          "Value": {
            "type": "string"
          }
        },
        "required": [
          "Id",
          "Match",
          "Value"
        ],
        "additionalProperties": false
      },
      "BootstrapArrInstance": {
        "type": "object",
        "properties": {
          "Enabled": {
            "type": "boolean"
          },
          "Name": {
            "type": "string"
          },
          "Url": {
            "type": "string"
          },
          "UrlMappings": {
            "type": "string"
          }
        },
        "required": [
          "Enabled",
          "Name",
          "Url",
          "UrlMappings"
        ],
        "additionalProperties": false
      },
      "BootstrapPrivateConfig": {
        "type": "object",
        "properties": {
          "BazarrUrl": {
            "type": "string"
          },
          "BazarrUrlMappings": {
            "type": "string"
          },
          "CustomTagRuleSources": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/BootstrapCustomTagSource"
            }
          },
          "RadarrInstances": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/BootstrapArrInstance"
            }
          },
          "RadarrInstancesCorrupt": {
            "type": "boolean"
          },
          "RadarrUrl": {
            "type": "string"
          },
          "RadarrUrlMappings": {
            "type": "string"
          },
          "ShokoUrl": {
            "type": "string"
          },
          "ShokoUrlMappings": {
            "type": "string"
          },
          "SonarrInstances": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/BootstrapArrInstance"
            }
          },
          "SonarrInstancesCorrupt": {
            "type": "boolean"
          },
          "SonarrUrl": {
            "type": "string"
          },
          "SonarrUrlMappings": {
            "type": "string"
          }
        },
        "required": [
          "BazarrUrl",
          "BazarrUrlMappings",
          "CustomTagRuleSources",
          "RadarrInstances",
          "RadarrInstancesCorrupt",
          "RadarrUrl",
          "RadarrUrlMappings",
          "ShokoUrl",
          "ShokoUrlMappings",
          "SonarrInstances",
          "SonarrInstancesCorrupt",
          "SonarrUrl",
          "SonarrUrlMappings"
        ],
        "additionalProperties": false
      },
      "BootstrapTagImage": {
        "type": "object",
        "properties": {
          "Height": {
            "type": "integer"
          },
          "Slug": {
            "type": "string"
          },
          "Version": {
            "type": "string"
          },
          "Width": {
            "type": "integer"
          }
        },
        "required": [
          "Height",
          "Slug",
          "Version",
          "Width"
        ],
        "additionalProperties": false
      },
      "BootstrapCustomTagRule": {
        "type": "object",
        "properties": {
          "Icon": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Id": {
            "type": "string"
          },
          "Label": {
            "type": "string"
          }
        },
        "required": [
          "Icon",
          "Id",
          "Label"
        ],
        "additionalProperties": false
      },
      "Shortcut": {
        "type": "object",
        "properties": {
          "Category": {
            "type": "string"
          },
          "Key": {
            "type": "string"
          },
          "Label": {
            "type": "string"
          },
          "Name": {
            "type": "string"
          }
        },
        "required": [
          "Category",
          "Key",
          "Label",
          "Name"
        ],
        "additionalProperties": false
      },
      "TagGroupCaps": {
        "type": "object",
        "properties": {
          "AgeRating": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Awards": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Custom": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Genre": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Language": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Logos": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Quality": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Rating": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Status": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "AgeRating",
          "Awards",
          "Custom",
          "Genre",
          "Language",
          "Logos",
          "Quality",
          "Rating",
          "Status"
        ],
        "additionalProperties": false
      },
      "TagScopeSet": {
        "type": "object",
        "properties": {
          "ContinueWatching": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "Episodes": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "Movies": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "NextUp": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "Seasons": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "Series": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "ContinueWatching",
          "Episodes",
          "Movies",
          "NextUp",
          "Seasons",
          "Series"
        ],
        "additionalProperties": false
      },
      "TagGroupScopes": {
        "type": "object",
        "properties": {
          "AgeRating": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          },
          "Awards": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          },
          "Custom": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          },
          "Genre": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          },
          "Language": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          },
          "Logos": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          },
          "Quality": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          },
          "Rating": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          },
          "Status": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagScopeSet"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "AgeRating",
          "Awards",
          "Custom",
          "Genre",
          "Language",
          "Logos",
          "Quality",
          "Rating",
          "Status"
        ],
        "additionalProperties": false
      },
      "TagHiddenValues": {
        "type": "object",
        "properties": {
          "AgeRating": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "Awards": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "Custom": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "Genre": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "Language": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "Logos": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "Quality": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "Rating": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "Status": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "AgeRating",
          "Awards",
          "Custom",
          "Genre",
          "Language",
          "Logos",
          "Quality",
          "Rating",
          "Status"
        ],
        "additionalProperties": false
      },
      "TagKindLook": {
        "type": "object",
        "properties": {
          "Kind": {
            "type": "string"
          },
          "Opacity": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "Scale": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "Kind",
          "Opacity",
          "Scale"
        ],
        "additionalProperties": false
      },
      "TagLayoutGroupSlot": {
        "type": "object",
        "properties": {
          "Group": {
            "type": "string"
          },
          "Slot": {
            "type": "string"
          }
        },
        "required": [
          "Group",
          "Slot"
        ],
        "additionalProperties": false
      },
      "TagLayoutProfile": {
        "type": "object",
        "properties": {
          "Groups": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/TagLayoutGroupSlot"
            }
          }
        },
        "required": [
          "Groups"
        ],
        "additionalProperties": false
      },
      "TagLayoutProfiles": {
        "type": "object",
        "properties": {
          "Bands": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagLayoutProfile"
              },
              {
                "type": "null"
              }
            ]
          },
          "Caption": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagLayoutProfile"
              },
              {
                "type": "null"
              }
            ]
          },
          "Corners": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagLayoutProfile"
              },
              {
                "type": "null"
              }
            ]
          },
          "Minimal": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagLayoutProfile"
              },
              {
                "type": "null"
              }
            ]
          },
          "Summary": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagLayoutProfile"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "Bands",
          "Caption",
          "Corners",
          "Minimal",
          "Summary"
        ],
        "additionalProperties": false
      },
      "TagShapeLook": {
        "type": "object",
        "properties": {
          "Caps": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupCaps"
              },
              {
                "type": "null"
              }
            ]
          },
          "Density": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Layout": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Slots": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagLayoutGroupSlot"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGap": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagScale": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "Caps",
          "Density",
          "Layout",
          "Slots",
          "TagGap",
          "TagScale"
        ],
        "additionalProperties": false
      },
      "TagShapeOverrides": {
        "type": "object",
        "properties": {
          "Landscape": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagShapeLook"
              },
              {
                "type": "null"
              }
            ]
          },
          "List": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagShapeLook"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "Landscape",
          "List"
        ],
        "additionalProperties": false
      },
      "TagLookItemOverride": {
        "type": "object",
        "properties": {
          "Caps": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupCaps"
              },
              {
                "type": "null"
              }
            ]
          },
          "ColourPreset": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Density": {
            "type": "string"
          },
          "EdgeSpacing": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "ItemId": {
            "type": "string"
          },
          "Layout": {
            "type": "string"
          },
          "LockedAt": {
            "type": "integer"
          },
          "Scope": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Shapes": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagShapeOverrides"
              },
              {
                "type": "null"
              }
            ]
          },
          "Slots": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagLayoutGroupSlot"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGap": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagScale": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "Caps",
          "ColourPreset",
          "Density",
          "EdgeSpacing",
          "ItemId",
          "Layout",
          "LockedAt",
          "Scope",
          "Shapes",
          "Slots",
          "TagGap",
          "TagScale"
        ],
        "additionalProperties": false
      },
      "TagLookCondition": {
        "type": "object",
        "properties": {
          "Field": {
            "type": "string"
          },
          "Value": {
            "type": "string"
          }
        },
        "required": [
          "Field",
          "Value"
        ],
        "additionalProperties": false
      },
      "TagLookRule": {
        "type": "object",
        "properties": {
          "ColourPreset": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Density": {
            "type": "string"
          },
          "Enabled": {
            "type": "boolean"
          },
          "Id": {
            "type": "string"
          },
          "Layout": {
            "type": "string"
          },
          "Shapes": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagShapeOverrides"
              },
              {
                "type": "null"
              }
            ]
          },
          "Slots": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagLayoutGroupSlot"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "When": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/TagLookCondition"
            }
          }
        },
        "required": [
          "ColourPreset",
          "Density",
          "Enabled",
          "Id",
          "Layout",
          "Shapes",
          "Slots",
          "When"
        ],
        "additionalProperties": false
      },
      "BootstrapPublicConfig": {
        "type": "object",
        "properties": {
          "ActiveStreamsAllUsers": {
            "type": "boolean"
          },
          "ActiveStreamsEnabled": {
            "type": "boolean"
          },
          "ActivityFeedEnabled": {
            "type": "boolean"
          },
          "ActivityFeedShowActiveStreams": {
            "type": "boolean"
          },
          "ActivityFeedShowFavorited": {
            "type": "boolean"
          },
          "ActivityFeedShowReviewed": {
            "type": "boolean"
          },
          "ActivityFeedShowWatched": {
            "type": "boolean"
          },
          "ActivityFeedUseCustomTabs": {
            "type": "boolean"
          },
          "ActivityFeedUseNativeTab": {
            "type": "boolean"
          },
          "AddRequestedMediaToWatchlist": {
            "type": "boolean"
          },
          "AgeRatingTagsEnabled": {
            "type": "boolean"
          },
          "AgeRatingTagsPosition": {
            "type": "string"
          },
          "AnalyticsEnabled": {
            "type": "boolean"
          },
          "AnalyticsShareUsageCounts": {
            "type": "boolean"
          },
          "ArrArrivalActive": {
            "type": "boolean"
          },
          "ArrLinksEnabled": {
            "type": "boolean"
          },
          "ArrLinksShowStatusSingle": {
            "type": "boolean"
          },
          "ArrProgressActive": {
            "type": "boolean"
          },
          "ArrSearchEnabled": {
            "type": "boolean"
          },
          "ArrSearchManageEnabled": {
            "type": "boolean"
          },
          "ArrTagsLinksFilter": {
            "type": "string"
          },
          "ArrTagsLinksHideFilter": {
            "type": "string"
          },
          "ArrTagsPrefix": {
            "type": "string"
          },
          "ArrTagsShowAsLinks": {
            "type": "boolean"
          },
          "ArrTagsSyncEnabled": {
            "type": "boolean"
          },
          "AspectRatioTagOrder": {
            "type": "integer"
          },
          "AudioInfoTagOrder": {
            "type": "integer"
          },
          "AudioLanguageTagPrefix": {
            "type": "string"
          },
          "AudioLanguageTagShowAsLinks": {
            "type": "boolean"
          },
          "AudioLanguageTagSyncEnabled": {
            "type": "boolean"
          },
          "AutoPauseEnabled": {
            "type": "boolean"
          },
          "AutoPipEnabled": {
            "type": "boolean"
          },
          "AutoResumeEnabled": {
            "type": "boolean"
          },
          "AutoSkipCommercial": {
            "type": "boolean"
          },
          "AutoSkipIntro": {
            "type": "boolean"
          },
          "AutoSkipOutro": {
            "type": "boolean"
          },
          "AutoSkipPreview": {
            "type": "boolean"
          },
          "AutoSkipRecap": {
            "type": "boolean"
          },
          "AwardsTagImageArrangement": {
            "type": "string"
          },
          "AwardsTagImageSizes": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "AwardsTagImages": {
            "anyOf": [
              {
                "type": "object",
                "additionalProperties": {
                  "$ref": "#/$defs/BootstrapTagImage"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "AwardsTagsCertifiedFresh": {
            "type": "boolean"
          },
          "AwardsTagsEmmy": {
            "type": "boolean"
          },
          "AwardsTagsEnabled": {
            "type": "boolean"
          },
          "AwardsTagsImdb": {
            "type": "boolean"
          },
          "AwardsTagsLetterboxd": {
            "type": "boolean"
          },
          "AwardsTagsOrder": {
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "AwardsTagsOscar": {
            "type": "boolean"
          },
          "AwardsTagsPosition": {
            "type": "string"
          },
          "BitrateTagOrder": {
            "type": "integer"
          },
          "BookmarksEnabled": {
            "type": "boolean"
          },
          "BookmarksUseCustomTabs": {
            "type": "boolean"
          },
          "BookmarksUseNativeTab": {
            "type": "boolean"
          },
          "BookmarksUsePluginPages": {
            "type": "boolean"
          },
          "CalendarFilterByLibraryAccess": {
            "type": "boolean"
          },
          "CalendarFirstDayOfWeek": {
            "type": "string"
          },
          "CalendarForceOnlyRequested": {
            "type": "boolean"
          },
          "CalendarHighlightFavorites": {
            "type": "boolean"
          },
          "CalendarHighlightWatchedSeries": {
            "type": "boolean"
          },
          "CalendarPageEnabled": {
            "type": "boolean"
          },
          "CalendarShowOnlyRequested": {
            "type": "boolean"
          },
          "CalendarTimeFormat": {
            "type": "string"
          },
          "CalendarUseCustomTabs": {
            "type": "boolean"
          },
          "CalendarUseNativeTab": {
            "type": "boolean"
          },
          "CalendarUsePluginPages": {
            "type": "boolean"
          },
          "CatchUpEnabled": {
            "type": "boolean"
          },
          "CatchUpUseCustomTabs": {
            "type": "boolean"
          },
          "CatchUpUseNativeTab": {
            "type": "boolean"
          },
          "CatchUpUsePluginPages": {
            "type": "boolean"
          },
          "ClearLocalStorageTimestamp": {
            "type": "integer"
          },
          "ClearTranslationCacheTimestamp": {
            "type": "integer"
          },
          "ColoredActivityIconsEnabled": {
            "type": "boolean"
          },
          "ColoredRatingsEnabled": {
            "type": "boolean"
          },
          "CustomTagRules": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/BootstrapCustomTagRule"
            }
          },
          "CustomTagsEnabled": {
            "type": "boolean"
          },
          "CustomTagsPosition": {
            "type": "string"
          },
          "DEFAULT_PROVIDERS": {
            "type": "string"
          },
          "DEFAULT_REGION": {
            "type": "string"
          },
          "DefaultLanguage": {
            "type": "string"
          },
          "DefaultSubtitleFont": {
            "type": "integer"
          },
          "DefaultSubtitleSize": {
            "type": "integer"
          },
          "DefaultSubtitleStyle": {
            "type": "integer"
          },
          "DefaultSubtitleTextEffect": {
            "type": "integer"
          },
          "DisableAllShortcuts": {
            "type": "boolean"
          },
          "DisableCustomSubtitleStyles": {
            "type": "boolean"
          },
          "DisableTagsOnSearchPage": {
            "type": "boolean"
          },
          "DoesTheDogDieEnabled": {
            "type": "boolean"
          },
          "DownloadsFilterByUserRequests": {
            "type": "boolean"
          },
          "DownloadsHistoryAdminOnly": {
            "type": "boolean"
          },
          "DownloadsPageEnabled": {
            "type": "boolean"
          },
          "DownloadsPagePollingEnabled": {
            "type": "boolean"
          },
          "DownloadsPageShowIssues": {
            "type": "boolean"
          },
          "DownloadsPollIntervalSeconds": {
            "type": "integer"
          },
          "DownloadsShowHistory": {
            "type": "boolean"
          },
          "DownloadsStatusBadgeAccent": {
            "type": "boolean"
          },
          "DownloadsStatusBadgeEnabled": {
            "type": "boolean"
          },
          "DownloadsTabBadgeAccent": {
            "type": "boolean"
          },
          "DownloadsTabBadgeEnabled": {
            "type": "boolean"
          },
          "DownloadsUseCustomTabs": {
            "type": "boolean"
          },
          "DownloadsUseNativeTab": {
            "type": "boolean"
          },
          "DownloadsUsePluginPages": {
            "type": "boolean"
          },
          "DynamicRangeTagOrder": {
            "type": "integer"
          },
          "EditionTagOrder": {
            "type": "integer"
          },
          "ElsewhereCustomBrandingIconVersion": {
            "type": "string"
          },
          "ElsewhereCustomBrandingImageUrl": {
            "type": "string"
          },
          "ElsewhereCustomBrandingText": {
            "type": "string"
          },
          "ElsewhereEnabled": {
            "type": "boolean"
          },
          "ElsewhereSeasonProviders": {
            "type": "boolean"
          },
          "ElsewhereUseSeerrRegion": {
            "type": "boolean"
          },
          "EnableCustomSplashScreen": {
            "type": "boolean"
          },
          "EnableLoginImage": {
            "type": "boolean"
          },
          "EnableTagsLocalStorageFallback": {
            "type": "boolean"
          },
          "FrameRateTagOrder": {
            "type": "integer"
          },
          "GenreTagsEnabled": {
            "type": "boolean"
          },
          "GenreTagsPosition": {
            "type": "string"
          },
          "HelpPanelAutocloseDelay": {
            "type": "integer"
          },
          "HiddenContentAdmin": {
            "type": "boolean"
          },
          "HiddenContentEnabled": {
            "type": "boolean"
          },
          "HiddenContentUseCustomTabs": {
            "type": "boolean"
          },
          "HiddenContentUseNativeTab": {
            "type": "boolean"
          },
          "HiddenContentUsePluginPages": {
            "type": "boolean"
          },
          "HideReviewsFromDisabledUsers": {
            "type": "boolean"
          },
          "HideReviewsFromHiddenUsers": {
            "type": "boolean"
          },
          "IGNORE_PROVIDERS": {
            "type": "string"
          },
          "IconStyle": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "JellyseerrAutoImportUsers": {
            "type": "boolean"
          },
          "JellyseerrAvailablePosterLinksToJellyfin": {
            "type": "boolean"
          },
          "JellyseerrBaseUrl": {
            "type": "string"
          },
          "JellyseerrDisableCache": {
            "type": "boolean"
          },
          "JellyseerrEnable4KRequests": {
            "type": "boolean"
          },
          "JellyseerrEnable4KTvRequests": {
            "type": "boolean"
          },
          "JellyseerrEnabled": {
            "type": "boolean"
          },
          "JellyseerrExcludeBlocklistedItems": {
            "type": "boolean"
          },
          "JellyseerrExcludeLibraryItems": {
            "type": "boolean"
          },
          "JellyseerrFilterContentRating": {
            "type": "boolean"
          },
          "JellyseerrFilterGenres": {
            "type": "boolean"
          },
          "JellyseerrFilterKeywords": {
            "type": "boolean"
          },
          "JellyseerrFilterLanguage": {
            "type": "boolean"
          },
          "JellyseerrFilterRole": {
            "type": "boolean"
          },
          "JellyseerrFilterRuntime": {
            "type": "boolean"
          },
          "JellyseerrFilterScore": {
            "type": "boolean"
          },
          "JellyseerrFilterStreaming": {
            "type": "boolean"
          },
          "JellyseerrFilterVotes": {
            "type": "boolean"
          },
          "JellyseerrFilterYear": {
            "type": "boolean"
          },
          "JellyseerrSearchExcludeLibraryItems": {
            "type": "boolean"
          },
          "JellyseerrShowAdvanced": {
            "type": "boolean"
          },
          "JellyseerrShowCollectionDiscovery": {
            "type": "boolean"
          },
          "JellyseerrShowDetailPageLink": {
            "type": "boolean"
          },
          "JellyseerrShowDetailPageLinkAsText": {
            "type": "boolean"
          },
          "JellyseerrShowGenreDiscovery": {
            "type": "boolean"
          },
          "JellyseerrShowIssueIndicator": {
            "type": "boolean"
          },
          "JellyseerrShowNetworkDiscovery": {
            "type": "boolean"
          },
          "JellyseerrShowPersonDiscovery": {
            "type": "boolean"
          },
          "JellyseerrShowQuotaInfo": {
            "type": "boolean"
          },
          "JellyseerrShowRecommended": {
            "type": "boolean"
          },
          "JellyseerrShowReportButton": {
            "type": "boolean"
          },
          "JellyseerrShowRequestMoreOnSeries": {
            "type": "boolean"
          },
          "JellyseerrShowSearchResults": {
            "type": "boolean"
          },
          "JellyseerrShowSimilar": {
            "type": "boolean"
          },
          "JellyseerrShowTagDiscovery": {
            "type": "boolean"
          },
          "JellyseerrSingleSeasonRequestOnly": {
            "type": "boolean"
          },
          "JellyseerrUrlMappings": {
            "type": "string"
          },
          "JellyseerrUseMoreInfoModal": {
            "type": "boolean"
          },
          "JumpBackButtonEnabled": {
            "type": "boolean"
          },
          "LanguageTagsCountBadge": {
            "type": "string"
          },
          "LanguageTagsEnabled": {
            "type": "boolean"
          },
          "LanguageTagsMergeRegions": {
            "type": "boolean"
          },
          "LanguageTagsPosition": {
            "type": "string"
          },
          "LanguageTagsPriority": {
            "type": "string"
          },
          "LanguageTagsPriorityStrict": {
            "type": "boolean"
          },
          "LanguageTagsShowAudio": {
            "type": "boolean"
          },
          "LanguageTagsShowSubtitles": {
            "type": "boolean"
          },
          "LanguageTagsStyle": {
            "type": "string"
          },
          "LeavingSoonAvailable": {
            "type": "boolean"
          },
          "LeavingSoonPageEnabled": {
            "type": "boolean"
          },
          "LeavingSoonPageUseCustomTabs": {
            "type": "boolean"
          },
          "LeavingSoonPageUseNativeTab": {
            "type": "boolean"
          },
          "LeavingSoonPageUsePluginPages": {
            "type": "boolean"
          },
          "LeavingSoonProvider": {
            "type": "string"
          },
          "LetterboxdEnabled": {
            "type": "boolean"
          },
          "LogoTagsEnabled": {
            "type": "boolean"
          },
          "LogoTagsMaxLogos": {
            "type": "integer"
          },
          "LogoTagsMovieMode": {
            "type": "string"
          },
          "LogoTagsPosition": {
            "type": "string"
          },
          "LogoTagsSeriesMode": {
            "type": "string"
          },
          "LongPress2xEnabled": {
            "type": "boolean"
          },
          "MaintainerrActionsAvailable": {
            "type": "boolean"
          },
          "MaintenanceModeAction": {
            "type": "string"
          },
          "MaintenanceModeAffectedUsers": {
            "type": "string"
          },
          "MaintenanceModeEnabled": {
            "type": "boolean"
          },
          "MaintenanceModeEndsAt": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "MaintenanceModeMessage": {
            "type": "string"
          },
          "MdblistEnabled": {
            "type": "boolean"
          },
          "MdblistRatingsEnabled": {
            "type": "boolean"
          },
          "MdblistRatingsScale": {
            "type": "string"
          },
          "MdblistRatingsScaleOnPosters": {
            "type": "boolean"
          },
          "MdblistRatingsShowOnItemDetails": {
            "type": "boolean"
          },
          "MdblistRatingsShowPercentSymbol": {
            "type": "boolean"
          },
          "MdblistRatingsSourceScales": {
            "type": "string"
          },
          "MdblistRatingsSources": {
            "type": "string"
          },
          "MetadataIconsEnabled": {
            "type": "boolean"
          },
          "NativePosterTagsEnabled": {
            "type": "boolean"
          },
          "PauseScreenDelaySeconds": {
            "type": "integer"
          },
          "PauseScreenEnabled": {
            "type": "boolean"
          },
          "PeopleTagsEnabled": {
            "type": "boolean"
          },
          "PipButtonEnabled": {
            "type": "boolean"
          },
          "PluginIconsEnabled": {
            "type": "boolean"
          },
          "QualityAudioDisplayMode": {
            "type": "string"
          },
          "QualityHdrDisplayMode": {
            "type": "string"
          },
          "QualityHideSdr": {
            "type": "boolean"
          },
          "QualityMinimumResolution": {
            "type": "string"
          },
          "QualityTagImages": {
            "anyOf": [
              {
                "type": "object",
                "additionalProperties": {
                  "$ref": "#/$defs/BootstrapTagImage"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityTagsAudioLanguageFromUser": {
            "type": "boolean"
          },
          "QualityTagsEnabled": {
            "type": "boolean"
          },
          "QualityTagsPosition": {
            "type": "string"
          },
          "QualityTagsPreferredAudioLanguage": {
            "type": "string"
          },
          "QualityVideoCodecDisplayMode": {
            "type": "string"
          },
          "RandomButtonEnabled": {
            "type": "boolean"
          },
          "RandomIncludeMovies": {
            "type": "boolean"
          },
          "RandomIncludeShows": {
            "type": "boolean"
          },
          "RandomScopeCurrentContainer": {
            "type": "boolean"
          },
          "RandomUnwatchedOnly": {
            "type": "boolean"
          },
          "RatingTagsColorByScore": {
            "type": "boolean"
          },
          "RatingTagsEnabled": {
            "type": "boolean"
          },
          "RatingTagsMinScore": {
            "type": "number"
          },
          "RatingTagsOnContinueWatching": {
            "type": "boolean"
          },
          "RatingTagsOnEpisodes": {
            "type": "boolean"
          },
          "RatingTagsOnMovies": {
            "type": "boolean"
          },
          "RatingTagsOnNextUp": {
            "type": "boolean"
          },
          "RatingTagsOnSeasons": {
            "type": "boolean"
          },
          "RatingTagsOnSeries": {
            "type": "boolean"
          },
          "RatingTagsPosition": {
            "type": "string"
          },
          "RatingTagsShowCommunity": {
            "type": "boolean"
          },
          "RatingTagsShowCritic": {
            "type": "boolean"
          },
          "RatingTagsSources": {
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "RecommendationsPageEnabled": {
            "type": "boolean"
          },
          "RecommendationsUseCustomTabs": {
            "type": "boolean"
          },
          "RecommendationsUseNativeTab": {
            "type": "boolean"
          },
          "RemovalRequestsAvailable": {
            "type": "boolean"
          },
          "RemoveContinueWatchingEnabled": {
            "type": "boolean"
          },
          "ResolutionTagOrder": {
            "type": "integer"
          },
          "ReviewTranslationEnabled": {
            "type": "boolean"
          },
          "ReviewTranslationServer": {
            "type": "boolean"
          },
          "ReviewsExpandedByDefault": {
            "type": "boolean"
          },
          "RuntimeTagOrder": {
            "type": "integer"
          },
          "SeriesQualityAggregation": {
            "type": "string"
          },
          "ShokoConfigured": {
            "type": "boolean"
          },
          "Shortcuts": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/Shortcut"
            }
          },
          "ShowAnilistReviews": {
            "type": "boolean"
          },
          "ShowArrLinksAsText": {
            "type": "boolean"
          },
          "ShowAspectRatioTag": {
            "type": "boolean"
          },
          "ShowAudioInfoTag": {
            "type": "boolean"
          },
          "ShowAudioLanguages": {
            "type": "boolean"
          },
          "ShowAwards": {
            "type": "boolean"
          },
          "ShowBitrateTag": {
            "type": "boolean"
          },
          "ShowCollectionsInSearch": {
            "type": "boolean"
          },
          "ShowDownloadsInRequests": {
            "type": "boolean"
          },
          "ShowDynamicRangeTag": {
            "type": "boolean"
          },
          "ShowEditionTag": {
            "type": "boolean"
          },
          "ShowElsewhereOnJellyseerr": {
            "type": "boolean"
          },
          "ShowFileSizes": {
            "type": "boolean"
          },
          "ShowFrameRateTag": {
            "type": "boolean"
          },
          "ShowItemBitrate": {
            "type": "boolean"
          },
          "ShowLetterboxdLinkAsText": {
            "type": "boolean"
          },
          "ShowLowQualitySourceTag": {
            "type": "boolean"
          },
          "ShowPlaybackRatingBadge": {
            "type": "boolean"
          },
          "ShowRatingInPlayer": {
            "type": "boolean"
          },
          "ShowReleaseDates": {
            "type": "boolean"
          },
          "ShowResolutionTag": {
            "type": "boolean"
          },
          "ShowReviews": {
            "type": "boolean"
          },
          "ShowRuntimeTag": {
            "type": "boolean"
          },
          "ShowSourceTag": {
            "type": "boolean"
          },
          "ShowSpecialFormatTag": {
            "type": "boolean"
          },
          "ShowUserRatingDash": {
            "type": "boolean"
          },
          "ShowUserRatingOnPosters": {
            "type": "boolean"
          },
          "ShowUserReviews": {
            "type": "boolean"
          },
          "ShowVersionsTag": {
            "type": "boolean"
          },
          "ShowVideoCodecTag": {
            "type": "boolean"
          },
          "ShowWatchProgress": {
            "type": "boolean"
          },
          "SourceTagOrder": {
            "type": "integer"
          },
          "SpecialFormatTagOrder": {
            "type": "integer"
          },
          "SplashScreenImageUrl": {
            "type": "string"
          },
          "SpoilerAdvancedMode": {
            "type": "boolean"
          },
          "SpoilerAutoEnableOnFirstPlay": {
            "type": "boolean"
          },
          "SpoilerAutoEnableSeries": {
            "type": "boolean"
          },
          "SpoilerBlurEnabled": {
            "type": "boolean"
          },
          "SpoilerBlurIntensity": {
            "type": "integer"
          },
          "SpoilerBlurTrickplay": {
            "type": "boolean"
          },
          "SpoilerKeepEpisodeThumbnails": {
            "type": "boolean"
          },
          "SpoilerKeepSeasonPosters": {
            "type": "boolean"
          },
          "SpoilerReplaceTitle": {
            "type": "boolean"
          },
          "SpoilerStripCast": {
            "type": "boolean"
          },
          "SpoilerStripChapters": {
            "type": "boolean"
          },
          "SpoilerStripOverview": {
            "type": "boolean"
          },
          "SpoilerStripPremiereDate": {
            "type": "boolean"
          },
          "SpoilerStripRatings": {
            "type": "boolean"
          },
          "SpoilerStripReviews": {
            "type": "boolean"
          },
          "SpoilerStripSeriesOverview": {
            "type": "boolean"
          },
          "SpoilerStripTaglines": {
            "type": "boolean"
          },
          "SpoilerStripTags": {
            "type": "boolean"
          },
          "StatusTagsDirectPlay": {
            "type": "boolean"
          },
          "StatusTagsEnabled": {
            "type": "boolean"
          },
          "StatusTagsJustAdded": {
            "type": "boolean"
          },
          "StatusTagsJustAddedDays": {
            "type": "integer"
          },
          "StatusTagsLeaving": {
            "type": "boolean"
          },
          "StatusTagsMilestones": {
            "type": "boolean"
          },
          "StatusTagsNewRelease": {
            "type": "boolean"
          },
          "StatusTagsNewReleaseDays": {
            "type": "integer"
          },
          "StatusTagsOnCollections": {
            "type": "boolean"
          },
          "StatusTagsPosition": {
            "type": "string"
          },
          "StatusTagsScenes": {
            "type": "boolean"
          },
          "StatusTagsSchedule": {
            "type": "boolean"
          },
          "StatusTagsSeriesStatus": {
            "type": "boolean"
          },
          "StatusTagsTrending": {
            "type": "boolean"
          },
          "SubtitleSyncButtonEnabled": {
            "type": "boolean"
          },
          "SyncJellyseerrWatchlist": {
            "type": "boolean"
          },
          "TagCacheServerMode": {
            "type": "boolean"
          },
          "TagEdgeSpacing": {
            "type": "string"
          },
          "TagGap": {
            "type": "string"
          },
          "TagGroupCaps": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupCaps"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGroupOrder": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGroupScopes": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupScopes"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagHiddenAgeRatings": {
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "TagHiddenValues": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagHiddenValues"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagKindLooks": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagKindLook"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLabelDensity": {
            "type": "string"
          },
          "TagLayout": {
            "type": "string"
          },
          "TagLayouts": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagLayoutProfiles"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLookItemOverrides": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagLookItemOverride"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLookRules": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagLookRule"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagScale": {
            "type": "string"
          },
          "TagShapeOverrides": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagShapeOverrides"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagStylePreset": {
            "type": "string"
          },
          "TagStyleWebActive": {
            "type": "boolean"
          },
          "TagStylesAllowUserPreset": {
            "type": "boolean"
          },
          "TagTextOverrides": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagsCacheTtlDays": {
            "type": "integer"
          },
          "TagsHideOnHover": {
            "type": "boolean"
          },
          "ThemeSelectorEnabled": {
            "type": "boolean"
          },
          "TmdbEnabled": {
            "type": "boolean"
          },
          "ToastDuration": {
            "type": "integer"
          },
          "UseIcons": {
            "type": "boolean"
          },
          "VersionsTagOrder": {
            "type": "integer"
          },
          "VideoCodecTagOrder": {
            "type": "integer"
          },
          "WatchProgressDefaultMode": {
            "type": "string"
          },
          "WatchProgressTimeFormat": {
            "type": "string"
          }
        },
        "required": [
          "ActiveStreamsAllUsers",
          "ActiveStreamsEnabled",
          "ActivityFeedEnabled",
          "ActivityFeedShowActiveStreams",
          "ActivityFeedShowFavorited",
          "ActivityFeedShowReviewed",
          "ActivityFeedShowWatched",
          "ActivityFeedUseCustomTabs",
          "ActivityFeedUseNativeTab",
          "AddRequestedMediaToWatchlist",
          "AgeRatingTagsEnabled",
          "AgeRatingTagsPosition",
          "AnalyticsEnabled",
          "AnalyticsShareUsageCounts",
          "ArrArrivalActive",
          "ArrLinksEnabled",
          "ArrLinksShowStatusSingle",
          "ArrProgressActive",
          "ArrSearchEnabled",
          "ArrSearchManageEnabled",
          "ArrTagsLinksFilter",
          "ArrTagsLinksHideFilter",
          "ArrTagsPrefix",
          "ArrTagsShowAsLinks",
          "ArrTagsSyncEnabled",
          "AspectRatioTagOrder",
          "AudioInfoTagOrder",
          "AudioLanguageTagPrefix",
          "AudioLanguageTagShowAsLinks",
          "AudioLanguageTagSyncEnabled",
          "AutoPauseEnabled",
          "AutoPipEnabled",
          "AutoResumeEnabled",
          "AutoSkipCommercial",
          "AutoSkipIntro",
          "AutoSkipOutro",
          "AutoSkipPreview",
          "AutoSkipRecap",
          "AwardsTagImageArrangement",
          "AwardsTagImageSizes",
          "AwardsTagImages",
          "AwardsTagsCertifiedFresh",
          "AwardsTagsEmmy",
          "AwardsTagsEnabled",
          "AwardsTagsImdb",
          "AwardsTagsLetterboxd",
          "AwardsTagsOrder",
          "AwardsTagsOscar",
          "AwardsTagsPosition",
          "BitrateTagOrder",
          "BookmarksEnabled",
          "BookmarksUseCustomTabs",
          "BookmarksUseNativeTab",
          "BookmarksUsePluginPages",
          "CalendarFilterByLibraryAccess",
          "CalendarFirstDayOfWeek",
          "CalendarForceOnlyRequested",
          "CalendarHighlightFavorites",
          "CalendarHighlightWatchedSeries",
          "CalendarPageEnabled",
          "CalendarShowOnlyRequested",
          "CalendarTimeFormat",
          "CalendarUseCustomTabs",
          "CalendarUseNativeTab",
          "CalendarUsePluginPages",
          "CatchUpEnabled",
          "CatchUpUseCustomTabs",
          "CatchUpUseNativeTab",
          "CatchUpUsePluginPages",
          "ClearLocalStorageTimestamp",
          "ClearTranslationCacheTimestamp",
          "ColoredActivityIconsEnabled",
          "ColoredRatingsEnabled",
          "CustomTagRules",
          "CustomTagsEnabled",
          "CustomTagsPosition",
          "DEFAULT_PROVIDERS",
          "DEFAULT_REGION",
          "DefaultLanguage",
          "DefaultSubtitleFont",
          "DefaultSubtitleSize",
          "DefaultSubtitleStyle",
          "DefaultSubtitleTextEffect",
          "DisableAllShortcuts",
          "DisableCustomSubtitleStyles",
          "DisableTagsOnSearchPage",
          "DoesTheDogDieEnabled",
          "DownloadsFilterByUserRequests",
          "DownloadsHistoryAdminOnly",
          "DownloadsPageEnabled",
          "DownloadsPagePollingEnabled",
          "DownloadsPageShowIssues",
          "DownloadsPollIntervalSeconds",
          "DownloadsShowHistory",
          "DownloadsStatusBadgeAccent",
          "DownloadsStatusBadgeEnabled",
          "DownloadsTabBadgeAccent",
          "DownloadsTabBadgeEnabled",
          "DownloadsUseCustomTabs",
          "DownloadsUseNativeTab",
          "DownloadsUsePluginPages",
          "DynamicRangeTagOrder",
          "EditionTagOrder",
          "ElsewhereCustomBrandingIconVersion",
          "ElsewhereCustomBrandingImageUrl",
          "ElsewhereCustomBrandingText",
          "ElsewhereEnabled",
          "ElsewhereSeasonProviders",
          "ElsewhereUseSeerrRegion",
          "EnableCustomSplashScreen",
          "EnableLoginImage",
          "EnableTagsLocalStorageFallback",
          "FrameRateTagOrder",
          "GenreTagsEnabled",
          "GenreTagsPosition",
          "HelpPanelAutocloseDelay",
          "HiddenContentAdmin",
          "HiddenContentEnabled",
          "HiddenContentUseCustomTabs",
          "HiddenContentUseNativeTab",
          "HiddenContentUsePluginPages",
          "HideReviewsFromDisabledUsers",
          "HideReviewsFromHiddenUsers",
          "IGNORE_PROVIDERS",
          "IconStyle",
          "JellyseerrAutoImportUsers",
          "JellyseerrAvailablePosterLinksToJellyfin",
          "JellyseerrBaseUrl",
          "JellyseerrDisableCache",
          "JellyseerrEnable4KRequests",
          "JellyseerrEnable4KTvRequests",
          "JellyseerrEnabled",
          "JellyseerrExcludeBlocklistedItems",
          "JellyseerrExcludeLibraryItems",
          "JellyseerrFilterContentRating",
          "JellyseerrFilterGenres",
          "JellyseerrFilterKeywords",
          "JellyseerrFilterLanguage",
          "JellyseerrFilterRole",
          "JellyseerrFilterRuntime",
          "JellyseerrFilterScore",
          "JellyseerrFilterStreaming",
          "JellyseerrFilterVotes",
          "JellyseerrFilterYear",
          "JellyseerrSearchExcludeLibraryItems",
          "JellyseerrShowAdvanced",
          "JellyseerrShowCollectionDiscovery",
          "JellyseerrShowDetailPageLink",
          "JellyseerrShowDetailPageLinkAsText",
          "JellyseerrShowGenreDiscovery",
          "JellyseerrShowIssueIndicator",
          "JellyseerrShowNetworkDiscovery",
          "JellyseerrShowPersonDiscovery",
          "JellyseerrShowQuotaInfo",
          "JellyseerrShowRecommended",
          "JellyseerrShowReportButton",
          "JellyseerrShowRequestMoreOnSeries",
          "JellyseerrShowSearchResults",
          "JellyseerrShowSimilar",
          "JellyseerrShowTagDiscovery",
          "JellyseerrSingleSeasonRequestOnly",
          "JellyseerrUrlMappings",
          "JellyseerrUseMoreInfoModal",
          "JumpBackButtonEnabled",
          "LanguageTagsCountBadge",
          "LanguageTagsEnabled",
          "LanguageTagsMergeRegions",
          "LanguageTagsPosition",
          "LanguageTagsPriority",
          "LanguageTagsPriorityStrict",
          "LanguageTagsShowAudio",
          "LanguageTagsShowSubtitles",
          "LanguageTagsStyle",
          "LeavingSoonAvailable",
          "LeavingSoonPageEnabled",
          "LeavingSoonPageUseCustomTabs",
          "LeavingSoonPageUseNativeTab",
          "LeavingSoonPageUsePluginPages",
          "LeavingSoonProvider",
          "LetterboxdEnabled",
          "LogoTagsEnabled",
          "LogoTagsMaxLogos",
          "LogoTagsMovieMode",
          "LogoTagsPosition",
          "LogoTagsSeriesMode",
          "LongPress2xEnabled",
          "MaintainerrActionsAvailable",
          "MaintenanceModeAction",
          "MaintenanceModeAffectedUsers",
          "MaintenanceModeEnabled",
          "MaintenanceModeEndsAt",
          "MaintenanceModeMessage",
          "MdblistEnabled",
          "MdblistRatingsEnabled",
          "MdblistRatingsScale",
          "MdblistRatingsScaleOnPosters",
          "MdblistRatingsShowOnItemDetails",
          "MdblistRatingsShowPercentSymbol",
          "MdblistRatingsSourceScales",
          "MdblistRatingsSources",
          "MetadataIconsEnabled",
          "NativePosterTagsEnabled",
          "PauseScreenDelaySeconds",
          "PauseScreenEnabled",
          "PeopleTagsEnabled",
          "PipButtonEnabled",
          "PluginIconsEnabled",
          "QualityAudioDisplayMode",
          "QualityHdrDisplayMode",
          "QualityHideSdr",
          "QualityMinimumResolution",
          "QualityTagImages",
          "QualityTagsAudioLanguageFromUser",
          "QualityTagsEnabled",
          "QualityTagsPosition",
          "QualityTagsPreferredAudioLanguage",
          "QualityVideoCodecDisplayMode",
          "RandomButtonEnabled",
          "RandomIncludeMovies",
          "RandomIncludeShows",
          "RandomScopeCurrentContainer",
          "RandomUnwatchedOnly",
          "RatingTagsColorByScore",
          "RatingTagsEnabled",
          "RatingTagsMinScore",
          "RatingTagsOnContinueWatching",
          "RatingTagsOnEpisodes",
          "RatingTagsOnMovies",
          "RatingTagsOnNextUp",
          "RatingTagsOnSeasons",
          "RatingTagsOnSeries",
          "RatingTagsPosition",
          "RatingTagsShowCommunity",
          "RatingTagsShowCritic",
          "RatingTagsSources",
          "RecommendationsPageEnabled",
          "RecommendationsUseCustomTabs",
          "RecommendationsUseNativeTab",
          "RemovalRequestsAvailable",
          "RemoveContinueWatchingEnabled",
          "ResolutionTagOrder",
          "ReviewTranslationEnabled",
          "ReviewTranslationServer",
          "ReviewsExpandedByDefault",
          "RuntimeTagOrder",
          "SeriesQualityAggregation",
          "ShokoConfigured",
          "Shortcuts",
          "ShowAnilistReviews",
          "ShowArrLinksAsText",
          "ShowAspectRatioTag",
          "ShowAudioInfoTag",
          "ShowAudioLanguages",
          "ShowAwards",
          "ShowBitrateTag",
          "ShowCollectionsInSearch",
          "ShowDownloadsInRequests",
          "ShowDynamicRangeTag",
          "ShowEditionTag",
          "ShowElsewhereOnJellyseerr",
          "ShowFileSizes",
          "ShowFrameRateTag",
          "ShowItemBitrate",
          "ShowLetterboxdLinkAsText",
          "ShowLowQualitySourceTag",
          "ShowPlaybackRatingBadge",
          "ShowRatingInPlayer",
          "ShowReleaseDates",
          "ShowResolutionTag",
          "ShowReviews",
          "ShowRuntimeTag",
          "ShowSourceTag",
          "ShowSpecialFormatTag",
          "ShowUserRatingDash",
          "ShowUserRatingOnPosters",
          "ShowUserReviews",
          "ShowVersionsTag",
          "ShowVideoCodecTag",
          "ShowWatchProgress",
          "SourceTagOrder",
          "SpecialFormatTagOrder",
          "SplashScreenImageUrl",
          "SpoilerAdvancedMode",
          "SpoilerAutoEnableOnFirstPlay",
          "SpoilerAutoEnableSeries",
          "SpoilerBlurEnabled",
          "SpoilerBlurIntensity",
          "SpoilerBlurTrickplay",
          "SpoilerKeepEpisodeThumbnails",
          "SpoilerKeepSeasonPosters",
          "SpoilerReplaceTitle",
          "SpoilerStripCast",
          "SpoilerStripChapters",
          "SpoilerStripOverview",
          "SpoilerStripPremiereDate",
          "SpoilerStripRatings",
          "SpoilerStripReviews",
          "SpoilerStripSeriesOverview",
          "SpoilerStripTaglines",
          "SpoilerStripTags",
          "StatusTagsDirectPlay",
          "StatusTagsEnabled",
          "StatusTagsJustAdded",
          "StatusTagsJustAddedDays",
          "StatusTagsLeaving",
          "StatusTagsMilestones",
          "StatusTagsNewRelease",
          "StatusTagsNewReleaseDays",
          "StatusTagsOnCollections",
          "StatusTagsPosition",
          "StatusTagsScenes",
          "StatusTagsSchedule",
          "StatusTagsSeriesStatus",
          "StatusTagsTrending",
          "SubtitleSyncButtonEnabled",
          "SyncJellyseerrWatchlist",
          "TagCacheServerMode",
          "TagEdgeSpacing",
          "TagGap",
          "TagGroupCaps",
          "TagGroupOrder",
          "TagGroupScopes",
          "TagHiddenAgeRatings",
          "TagHiddenValues",
          "TagKindLooks",
          "TagLabelDensity",
          "TagLayout",
          "TagLayouts",
          "TagLookItemOverrides",
          "TagLookRules",
          "TagScale",
          "TagShapeOverrides",
          "TagStylePreset",
          "TagStyleWebActive",
          "TagStylesAllowUserPreset",
          "TagTextOverrides",
          "TagsCacheTtlDays",
          "TagsHideOnHover",
          "ThemeSelectorEnabled",
          "TmdbEnabled",
          "ToastDuration",
          "UseIcons",
          "VersionsTagOrder",
          "VideoCodecTagOrder",
          "WatchProgressDefaultMode",
          "WatchProgressTimeFormat"
        ],
        "additionalProperties": false
      },
      "BookmarkItem": {
        "type": "object",
        "properties": {
          "CreatedAt": {
            "type": "string"
          },
          "EpisodeNumber": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "ItemId": {
            "type": "string"
          },
          "Label": {
            "type": "string"
          },
          "MediaType": {
            "type": "string"
          },
          "Name": {
            "type": "string"
          },
          "SeasonNumber": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "SyncedFrom": {
            "type": "string"
          },
          "Timestamp": {
            "type": "number"
          },
          "TmdbId": {
            "type": "string"
          },
          "TvdbId": {
            "type": "string"
          },
          "UpdatedAt": {
            "type": "string"
          }
        },
        "required": [
          "CreatedAt",
          "EpisodeNumber",
          "ItemId",
          "Label",
          "MediaType",
          "Name",
          "SeasonNumber",
          "SyncedFrom",
          "Timestamp",
          "TmdbId",
          "TvdbId",
          "UpdatedAt"
        ],
        "additionalProperties": false
      },
      "UserBookmark": {
        "type": "object",
        "properties": {
          "Bookmarks": {
            "type": "object",
            "additionalProperties": {
              "$ref": "#/$defs/BookmarkItem"
            }
          }
        },
        "required": [
          "Bookmarks"
        ],
        "additionalProperties": false
      },
      "BookmarkDocumentResponse": {
        "type": "object",
        "properties": {
          "Document": {
            "type": "string"
          },
          "Revision": {
            "type": "string"
          }
        },
        "required": [
          "Document",
          "Revision"
        ],
        "additionalProperties": false
      },
      "ElsewhereSettings": {
        "type": "object",
        "properties": {
          "Region": {
            "type": "string"
          },
          "Regions": {
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "SeasonProviders": {
            "type": "boolean"
          },
          "Services": {
            "type": "array",
            "items": {
              "type": "string"
            }
          }
        },
        "required": [
          "Region",
          "Regions",
          "SeasonProviders",
          "Services"
        ],
        "additionalProperties": false
      },
      "HiddenContentItem": {
        "type": "object",
        "properties": {
          "EpisodeNumber": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "HiddenAt": {
            "type": "string"
          },
          "HideScope": {
            "type": "string"
          },
          "ItemId": {
            "type": "string"
          },
          "Name": {
            "type": "string"
          },
          "PosterPath": {
            "type": "string"
          },
          "SeasonNumber": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "SeriesId": {
            "type": "string"
          },
          "SeriesName": {
            "type": "string"
          },
          "TmdbId": {
            "type": "string"
          },
          "Type": {
            "type": "string"
          }
        },
        "required": [
          "EpisodeNumber",
          "HiddenAt",
          "HideScope",
          "ItemId",
          "Name",
          "PosterPath",
          "SeasonNumber",
          "SeriesId",
          "SeriesName",
          "TmdbId",
          "Type"
        ],
        "additionalProperties": false
      },
      "HiddenContentSettings": {
        "type": "object",
        "properties": {
          "Enabled": {
            "type": "boolean"
          },
          "ExperimentalHideCollections": {
            "type": "boolean"
          },
          "FilterCalendar": {
            "type": "boolean"
          },
          "FilterContinueWatching": {
            "type": "boolean"
          },
          "FilterDiscovery": {
            "type": "boolean"
          },
          "FilterLibrary": {
            "type": "boolean"
          },
          "FilterNextUp": {
            "type": "boolean"
          },
          "FilterRecommendations": {
            "type": "boolean"
          },
          "FilterRequests": {
            "type": "boolean"
          },
          "FilterSearch": {
            "type": "boolean"
          },
          "FilterUpcoming": {
            "type": "boolean"
          },
          "ShowButtonCast": {
            "type": "boolean"
          },
          "ShowButtonDetails": {
            "type": "boolean"
          },
          "ShowButtonJellyseerr": {
            "type": "boolean"
          },
          "ShowButtonLibrary": {
            "type": "boolean"
          },
          "ShowHideButtons": {
            "type": "boolean"
          },
          "ShowHideConfirmation": {
            "type": "boolean"
          }
        },
        "required": [
          "Enabled",
          "ExperimentalHideCollections",
          "FilterCalendar",
          "FilterContinueWatching",
          "FilterDiscovery",
          "FilterLibrary",
          "FilterNextUp",
          "FilterRecommendations",
          "FilterRequests",
          "FilterSearch",
          "FilterUpcoming",
          "ShowButtonCast",
          "ShowButtonDetails",
          "ShowButtonJellyseerr",
          "ShowButtonLibrary",
          "ShowHideButtons",
          "ShowHideConfirmation"
        ],
        "additionalProperties": false
      },
      "UserHiddenContent": {
        "type": "object",
        "properties": {
          "Items": {
            "type": "object",
            "additionalProperties": {
              "$ref": "#/$defs/HiddenContentItem"
            }
          },
          "Settings": {
            "$ref": "#/$defs/HiddenContentSettings"
          },
          "StartAnew": {
            "type": "boolean"
          }
        },
        "required": [
          "Items",
          "Settings"
        ],
        "additionalProperties": false
      },
      "TagLayoutLock": {
        "type": "object",
        "properties": {
          "Caps": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupCaps"
              },
              {
                "type": "null"
              }
            ]
          },
          "ColourPreset": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Density": {
            "type": "string"
          },
          "EdgeSpacing": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Layout": {
            "type": "string"
          },
          "LockedAt": {
            "type": "integer"
          },
          "Scope": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Shapes": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagShapeOverrides"
              },
              {
                "type": "null"
              }
            ]
          },
          "Slots": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagLayoutGroupSlot"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGap": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagScale": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "Caps",
          "ColourPreset",
          "Density",
          "EdgeSpacing",
          "Layout",
          "LockedAt",
          "Scope",
          "Shapes",
          "Slots",
          "TagGap",
          "TagScale"
        ],
        "additionalProperties": false
      },
      "BootstrapSettings": {
        "type": "object",
        "properties": {
          "AgeRatingTagsEnabled": {
            "type": "boolean"
          },
          "AgeRatingTagsPosition": {
            "type": "string"
          },
          "AspectRatioTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "AudioInfoTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "AutoPauseEnabled": {
            "type": "boolean"
          },
          "AutoPipEnabled": {
            "type": "boolean"
          },
          "AutoResumeEnabled": {
            "type": "boolean"
          },
          "AutoSkipCommercial": {
            "type": "boolean"
          },
          "AutoSkipIntro": {
            "type": "boolean"
          },
          "AutoSkipOutro": {
            "type": "boolean"
          },
          "AutoSkipPreview": {
            "type": "boolean"
          },
          "AutoSkipRecap": {
            "type": "boolean"
          },
          "AwardsTagsEnabled": {
            "type": "boolean"
          },
          "AwardsTagsPosition": {
            "type": "string"
          },
          "BitrateTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "CalendarDefaultViewMode": {
            "type": "string"
          },
          "CalendarDisplayMode": {
            "type": "string"
          },
          "ContentWarningsExpanded": {
            "type": "boolean"
          },
          "CustomSubtitleBgColor": {
            "type": "string"
          },
          "CustomSubtitleTextColor": {
            "type": "string"
          },
          "CustomTagsEnabled": {
            "type": "boolean"
          },
          "CustomTagsPosition": {
            "type": "string"
          },
          "DisableCustomSubtitleStyles": {
            "type": "boolean"
          },
          "DisplayLanguage": {
            "type": "string"
          },
          "DynamicRangeTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "EditionTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "FrameRateTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "GenreTagsEnabled": {
            "type": "boolean"
          },
          "GenreTagsPosition": {
            "type": "string"
          },
          "IsAdmin": {
            "type": "boolean"
          },
          "ItemBitrateMode": {
            "type": "string"
          },
          "JumpBackButtonEnabled": {
            "type": "boolean"
          },
          "LanguageTagsCountBadge": {
            "type": "string"
          },
          "LanguageTagsEnabled": {
            "type": "boolean"
          },
          "LanguageTagsPosition": {
            "type": "string"
          },
          "LanguageTagsPriority": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "LanguageTagsPriorityStrict": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "LanguageTagsShowAudio": {
            "type": "boolean"
          },
          "LanguageTagsShowSubtitles": {
            "type": "boolean"
          },
          "LanguageTagsStyle": {
            "type": "string"
          },
          "LastOpenedTab": {
            "type": "string"
          },
          "LogoTagsEnabled": {
            "type": "boolean"
          },
          "LogoTagsPosition": {
            "type": "string"
          },
          "LongPress2xEnabled": {
            "type": "boolean"
          },
          "NativePosterDateLocale": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "NativePosterTimeZone": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "PauseScreenDelaySeconds": {
            "type": "integer"
          },
          "PauseScreenEnabled": {
            "type": "boolean"
          },
          "PeopleTagsEnabled": {
            "type": "boolean"
          },
          "PipButtonEnabled": {
            "type": "boolean"
          },
          "QualityAudioDisplayMode": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityHdrDisplayMode": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityHideSdr": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityMinimumResolution": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityTagsEnabled": {
            "type": "boolean"
          },
          "QualityTagsPosition": {
            "type": "string"
          },
          "QualityTagsPreferredAudioLanguage": {
            "type": "string"
          },
          "QualityVideoCodecDisplayMode": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "RandomButtonEnabled": {
            "type": "boolean"
          },
          "RandomIncludeMovies": {
            "type": "boolean"
          },
          "RandomIncludeShows": {
            "type": "boolean"
          },
          "RandomScopeCurrentContainer": {
            "type": "boolean"
          },
          "RandomSourceId": {
            "type": "string"
          },
          "RandomUnwatchedOnly": {
            "type": "boolean"
          },
          "RatingTagsColorByScore": {
            "type": "boolean"
          },
          "RatingTagsEnabled": {
            "type": "boolean"
          },
          "RatingTagsMinScore": {
            "type": "number"
          },
          "RatingTagsOnContinueWatching": {
            "type": "boolean"
          },
          "RatingTagsOnEpisodes": {
            "type": "boolean"
          },
          "RatingTagsOnMovies": {
            "type": "boolean"
          },
          "RatingTagsOnNextUp": {
            "type": "boolean"
          },
          "RatingTagsOnSeasons": {
            "type": "boolean"
          },
          "RatingTagsOnSeries": {
            "type": "boolean"
          },
          "RatingTagsPosition": {
            "type": "string"
          },
          "RatingTagsShowCommunity": {
            "type": "boolean"
          },
          "RatingTagsShowCritic": {
            "type": "boolean"
          },
          "RatingTagsSources": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "RemoveContinueWatchingEnabled": {
            "type": "boolean"
          },
          "RequestsStatusBadgeEnabled": {
            "type": "boolean"
          },
          "ResolutionTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "ReviewsExpandedByDefault": {
            "type": "boolean"
          },
          "RuntimeTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "SelectedFontFamilyPresetIndex": {
            "type": "integer"
          },
          "SelectedFontSizePresetIndex": {
            "type": "integer"
          },
          "SelectedStylePresetIndex": {
            "type": "integer"
          },
          "SelectedTextEffectPresetIndex": {
            "type": "integer"
          },
          "SeriesQualityAggregation": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowAspectRatioTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowAudioInfoTag": {
            "type": "boolean"
          },
          "ShowAudioLanguages": {
            "type": "boolean"
          },
          "ShowBitrateTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowDynamicRangeTag": {
            "type": "boolean"
          },
          "ShowEditionTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowFileSizes": {
            "type": "boolean"
          },
          "ShowFrameRateTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowItemBitrate": {
            "type": "boolean"
          },
          "ShowLowQualitySourceTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowRatingInPlayer": {
            "type": "boolean"
          },
          "ShowResolutionTag": {
            "type": "boolean"
          },
          "ShowRuntimeTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowSourceTag": {
            "type": "boolean"
          },
          "ShowSpecialFormatTag": {
            "type": "boolean"
          },
          "ShowVersionsTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowVideoCodecTag": {
            "type": "boolean"
          },
          "ShowWatchProgress": {
            "type": "boolean"
          },
          "SourceTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "SpecialFormatTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "StatusTagsDirectPlay": {
            "type": "boolean"
          },
          "StatusTagsEnabled": {
            "type": "boolean"
          },
          "StatusTagsJustAdded": {
            "type": "boolean"
          },
          "StatusTagsLeaving": {
            "type": "boolean"
          },
          "StatusTagsMilestones": {
            "type": "boolean"
          },
          "StatusTagsNewRelease": {
            "type": "boolean"
          },
          "StatusTagsPosition": {
            "type": "string"
          },
          "StatusTagsScenes": {
            "type": "boolean"
          },
          "StatusTagsSchedule": {
            "type": "boolean"
          },
          "StatusTagsSeriesStatus": {
            "type": "boolean"
          },
          "StatusTagsTrending": {
            "type": "boolean"
          },
          "SubtitleHorizontalPosition": {
            "type": "integer"
          },
          "SubtitleSyncButtonEnabled": {
            "type": "boolean"
          },
          "SubtitleVerticalPosition": {
            "type": "integer"
          },
          "TagEdgeSpacing": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGap": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGroupCaps": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupCaps"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGroupOrder": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGroupScopes": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupScopes"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagKindLooks": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagKindLook"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLabelDensity": {
            "type": "string"
          },
          "TagLayout": {
            "type": "string"
          },
          "TagLayoutLocks": {
            "anyOf": [
              {
                "type": "object",
                "additionalProperties": {
                  "$ref": "#/$defs/TagLayoutLock"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLayoutSettingsVersion": {
            "type": "integer"
          },
          "TagLayouts": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagLayoutProfiles"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLookRules": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagLookRule"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagScale": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagShapeOverrides": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagShapeOverrides"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagStylePreset": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagsHideOnHover": {
            "type": "boolean"
          },
          "UseNativePosterTags": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "UsingCustomColors": {
            "type": "boolean"
          },
          "VersionsTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "VideoCodecTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "WatchProgressMode": {
            "type": "string"
          },
          "WatchProgressTimeFormat": {
            "type": "string"
          }
        },
        "required": [
          "AgeRatingTagsEnabled",
          "AgeRatingTagsPosition",
          "AspectRatioTagOrder",
          "AudioInfoTagOrder",
          "AutoPauseEnabled",
          "AutoPipEnabled",
          "AutoResumeEnabled",
          "AutoSkipCommercial",
          "AutoSkipIntro",
          "AutoSkipOutro",
          "AutoSkipPreview",
          "AutoSkipRecap",
          "AwardsTagsEnabled",
          "AwardsTagsPosition",
          "BitrateTagOrder",
          "CalendarDefaultViewMode",
          "CalendarDisplayMode",
          "ContentWarningsExpanded",
          "CustomSubtitleBgColor",
          "CustomSubtitleTextColor",
          "CustomTagsEnabled",
          "CustomTagsPosition",
          "DisableCustomSubtitleStyles",
          "DisplayLanguage",
          "DynamicRangeTagOrder",
          "EditionTagOrder",
          "FrameRateTagOrder",
          "GenreTagsEnabled",
          "GenreTagsPosition",
          "IsAdmin",
          "ItemBitrateMode",
          "JumpBackButtonEnabled",
          "LanguageTagsCountBadge",
          "LanguageTagsEnabled",
          "LanguageTagsPosition",
          "LanguageTagsPriority",
          "LanguageTagsPriorityStrict",
          "LanguageTagsShowAudio",
          "LanguageTagsShowSubtitles",
          "LanguageTagsStyle",
          "LastOpenedTab",
          "LogoTagsEnabled",
          "LogoTagsPosition",
          "LongPress2xEnabled",
          "NativePosterDateLocale",
          "NativePosterTimeZone",
          "PauseScreenDelaySeconds",
          "PauseScreenEnabled",
          "PeopleTagsEnabled",
          "PipButtonEnabled",
          "QualityAudioDisplayMode",
          "QualityHdrDisplayMode",
          "QualityHideSdr",
          "QualityMinimumResolution",
          "QualityTagsEnabled",
          "QualityTagsPosition",
          "QualityTagsPreferredAudioLanguage",
          "QualityVideoCodecDisplayMode",
          "RandomButtonEnabled",
          "RandomIncludeMovies",
          "RandomIncludeShows",
          "RandomScopeCurrentContainer",
          "RandomSourceId",
          "RandomUnwatchedOnly",
          "RatingTagsColorByScore",
          "RatingTagsEnabled",
          "RatingTagsMinScore",
          "RatingTagsOnContinueWatching",
          "RatingTagsOnEpisodes",
          "RatingTagsOnMovies",
          "RatingTagsOnNextUp",
          "RatingTagsOnSeasons",
          "RatingTagsOnSeries",
          "RatingTagsPosition",
          "RatingTagsShowCommunity",
          "RatingTagsShowCritic",
          "RatingTagsSources",
          "RemoveContinueWatchingEnabled",
          "RequestsStatusBadgeEnabled",
          "ResolutionTagOrder",
          "ReviewsExpandedByDefault",
          "RuntimeTagOrder",
          "SelectedFontFamilyPresetIndex",
          "SelectedFontSizePresetIndex",
          "SelectedStylePresetIndex",
          "SelectedTextEffectPresetIndex",
          "SeriesQualityAggregation",
          "ShowAspectRatioTag",
          "ShowAudioInfoTag",
          "ShowAudioLanguages",
          "ShowBitrateTag",
          "ShowDynamicRangeTag",
          "ShowEditionTag",
          "ShowFileSizes",
          "ShowFrameRateTag",
          "ShowItemBitrate",
          "ShowLowQualitySourceTag",
          "ShowRatingInPlayer",
          "ShowResolutionTag",
          "ShowRuntimeTag",
          "ShowSourceTag",
          "ShowSpecialFormatTag",
          "ShowVersionsTag",
          "ShowVideoCodecTag",
          "ShowWatchProgress",
          "SourceTagOrder",
          "SpecialFormatTagOrder",
          "StatusTagsDirectPlay",
          "StatusTagsEnabled",
          "StatusTagsJustAdded",
          "StatusTagsLeaving",
          "StatusTagsMilestones",
          "StatusTagsNewRelease",
          "StatusTagsPosition",
          "StatusTagsScenes",
          "StatusTagsSchedule",
          "StatusTagsSeriesStatus",
          "StatusTagsTrending",
          "SubtitleHorizontalPosition",
          "SubtitleSyncButtonEnabled",
          "SubtitleVerticalPosition",
          "TagEdgeSpacing",
          "TagGap",
          "TagGroupCaps",
          "TagGroupOrder",
          "TagGroupScopes",
          "TagKindLooks",
          "TagLabelDensity",
          "TagLayout",
          "TagLayoutLocks",
          "TagLayoutSettingsVersion",
          "TagLayouts",
          "TagLookRules",
          "TagScale",
          "TagShapeOverrides",
          "TagStylePreset",
          "TagsHideOnHover",
          "UseNativePosterTags",
          "UsingCustomColors",
          "VersionsTagOrder",
          "VideoCodecTagOrder",
          "WatchProgressMode",
          "WatchProgressTimeFormat"
        ],
        "additionalProperties": false
      },
      "UserShortcuts": {
        "type": "object",
        "properties": {
          "Shortcuts": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/Shortcut"
            }
          }
        },
        "required": [
          "Shortcuts"
        ],
        "additionalProperties": false
      },
      "BootstrapUserDocuments": {
        "type": "object",
        "properties": {
          "Bookmark": {
            "anyOf": [
              {
                "$ref": "#/$defs/UserBookmark"
              },
              {
                "type": "null"
              }
            ]
          },
          "BookmarkSnapshot": {
            "anyOf": [
              {
                "$ref": "#/$defs/BookmarkDocumentResponse"
              },
              {
                "type": "null"
              }
            ]
          },
          "Elsewhere": {
            "anyOf": [
              {
                "$ref": "#/$defs/ElsewhereSettings"
              },
              {
                "type": "null"
              }
            ]
          },
          "HiddenContent": {
            "anyOf": [
              {
                "$ref": "#/$defs/UserHiddenContent"
              },
              {
                "type": "null"
              }
            ]
          },
          "Settings": {
            "anyOf": [
              {
                "$ref": "#/$defs/BootstrapSettings"
              },
              {
                "type": "null"
              }
            ]
          },
          "SettingsRevision": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Shortcuts": {
            "anyOf": [
              {
                "$ref": "#/$defs/UserShortcuts"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "Bookmark",
          "Elsewhere",
          "HiddenContent",
          "Settings",
          "SettingsRevision",
          "Shortcuts"
        ],
        "additionalProperties": false
      },
      "BootstrapResponse": {
        "type": "object",
        "properties": {
          "ActiveStreamsAllowed": {
            "type": "boolean"
          },
          "ComponentGroups": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/BootstrapComponentGroup"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "ComponentScripts": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "HasCustomTabs": {
            "type": "boolean"
          },
          "HasPluginPages": {
            "type": "boolean"
          },
          "Live": {
            "$ref": "#/$defs/BootstrapLive"
          },
          "Prefetched": {
            "$ref": "#/$defs/BootstrapPrefetched"
          },
          "PrivateConfig": {
            "anyOf": [
              {
                "$ref": "#/$defs/BootstrapPrivateConfig"
              },
              {
                "type": "null"
              }
            ]
          },
          "PublicConfig": {
            "$ref": "#/$defs/BootstrapPublicConfig"
          },
          "UserId": {
            "type": "string"
          },
          "UserSettings": {
            "$ref": "#/$defs/BootstrapUserDocuments"
          },
          "Version": {
            "type": "string"
          }
        },
        "required": [
          "ActiveStreamsAllowed",
          "ComponentGroups",
          "ComponentScripts",
          "HasCustomTabs",
          "HasPluginPages",
          "Live",
          "Prefetched",
          "PrivateConfig",
          "PublicConfig",
          "UserId",
          "UserSettings",
          "Version"
        ],
        "additionalProperties": false
      },
      "RevisionedSettingsResponse": {
        "type": "object",
        "properties": {
          "Revision": {
            "type": "string"
          },
          "Settings": {
            "$ref": "#/$defs/BootstrapSettings"
          }
        },
        "required": [
          "Revision",
          "Settings"
        ],
        "additionalProperties": false
      },
      "JellyfinEnhancedUserSettings": {
        "type": "object",
        "properties": {
          "AgeRatingTagsEnabled": {
            "type": "boolean"
          },
          "AgeRatingTagsPosition": {
            "type": "string"
          },
          "AspectRatioTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "AudioInfoTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "AutoPauseEnabled": {
            "type": "boolean"
          },
          "AutoPipEnabled": {
            "type": "boolean"
          },
          "AutoResumeEnabled": {
            "type": "boolean"
          },
          "AutoSkipCommercial": {
            "type": "boolean"
          },
          "AutoSkipIntro": {
            "type": "boolean"
          },
          "AutoSkipOutro": {
            "type": "boolean"
          },
          "AutoSkipPreview": {
            "type": "boolean"
          },
          "AutoSkipRecap": {
            "type": "boolean"
          },
          "AwardsTagsEnabled": {
            "type": "boolean"
          },
          "AwardsTagsPosition": {
            "type": "string"
          },
          "BitrateTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "CalendarDefaultViewMode": {
            "type": "string"
          },
          "CalendarDisplayMode": {
            "type": "string"
          },
          "ContentWarningsExpanded": {
            "type": "boolean"
          },
          "CustomSubtitleBgColor": {
            "type": "string"
          },
          "CustomSubtitleTextColor": {
            "type": "string"
          },
          "CustomTagsEnabled": {
            "type": "boolean"
          },
          "CustomTagsPosition": {
            "type": "string"
          },
          "DisableCustomSubtitleStyles": {
            "type": "boolean"
          },
          "DisplayLanguage": {
            "type": "string"
          },
          "DynamicRangeTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "EditionTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "FrameRateTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "GenreTagsEnabled": {
            "type": "boolean"
          },
          "GenreTagsPosition": {
            "type": "string"
          },
          "ItemBitrateMode": {
            "type": "string"
          },
          "JumpBackButtonEnabled": {
            "type": "boolean"
          },
          "LanguageTagsCountBadge": {
            "type": "string"
          },
          "LanguageTagsEnabled": {
            "type": "boolean"
          },
          "LanguageTagsPosition": {
            "type": "string"
          },
          "LanguageTagsPriority": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "LanguageTagsPriorityStrict": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "LanguageTagsShowAudio": {
            "type": "boolean"
          },
          "LanguageTagsShowSubtitles": {
            "type": "boolean"
          },
          "LanguageTagsStyle": {
            "type": "string"
          },
          "LastOpenedTab": {
            "type": "string"
          },
          "LogoTagsEnabled": {
            "type": "boolean"
          },
          "LogoTagsPosition": {
            "type": "string"
          },
          "LongPress2xEnabled": {
            "type": "boolean"
          },
          "NativePosterDateLocale": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "NativePosterTimeZone": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "PauseScreenDelaySeconds": {
            "type": "integer"
          },
          "PauseScreenEnabled": {
            "type": "boolean"
          },
          "PeopleTagsEnabled": {
            "type": "boolean"
          },
          "PipButtonEnabled": {
            "type": "boolean"
          },
          "QualityAudioDisplayMode": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityHdrDisplayMode": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityHideSdr": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityMinimumResolution": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "QualityTagsEnabled": {
            "type": "boolean"
          },
          "QualityTagsPosition": {
            "type": "string"
          },
          "QualityTagsPreferredAudioLanguage": {
            "type": "string"
          },
          "QualityVideoCodecDisplayMode": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "RandomButtonEnabled": {
            "type": "boolean"
          },
          "RandomIncludeMovies": {
            "type": "boolean"
          },
          "RandomIncludeShows": {
            "type": "boolean"
          },
          "RandomScopeCurrentContainer": {
            "type": "boolean"
          },
          "RandomSourceId": {
            "type": "string"
          },
          "RandomUnwatchedOnly": {
            "type": "boolean"
          },
          "RatingTagsColorByScore": {
            "type": "boolean"
          },
          "RatingTagsEnabled": {
            "type": "boolean"
          },
          "RatingTagsMinScore": {
            "type": "number"
          },
          "RatingTagsOnContinueWatching": {
            "type": "boolean"
          },
          "RatingTagsOnEpisodes": {
            "type": "boolean"
          },
          "RatingTagsOnMovies": {
            "type": "boolean"
          },
          "RatingTagsOnNextUp": {
            "type": "boolean"
          },
          "RatingTagsOnSeasons": {
            "type": "boolean"
          },
          "RatingTagsOnSeries": {
            "type": "boolean"
          },
          "RatingTagsPosition": {
            "type": "string"
          },
          "RatingTagsShowCommunity": {
            "type": "boolean"
          },
          "RatingTagsShowCritic": {
            "type": "boolean"
          },
          "RatingTagsSources": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "RemoveContinueWatchingEnabled": {
            "type": "boolean"
          },
          "RequestsStatusBadgeEnabled": {
            "type": "boolean"
          },
          "ResolutionTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "ReviewsExpandedByDefault": {
            "type": "boolean"
          },
          "RuntimeTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "SelectedFontFamilyPresetIndex": {
            "type": "integer"
          },
          "SelectedFontSizePresetIndex": {
            "type": "integer"
          },
          "SelectedStylePresetIndex": {
            "type": "integer"
          },
          "SelectedTextEffectPresetIndex": {
            "type": "integer"
          },
          "SeriesQualityAggregation": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowAspectRatioTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowAudioInfoTag": {
            "type": "boolean"
          },
          "ShowAudioLanguages": {
            "type": "boolean"
          },
          "ShowBitrateTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowDynamicRangeTag": {
            "type": "boolean"
          },
          "ShowEditionTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowFileSizes": {
            "type": "boolean"
          },
          "ShowFrameRateTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowItemBitrate": {
            "type": "boolean"
          },
          "ShowLowQualitySourceTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowRatingInPlayer": {
            "type": "boolean"
          },
          "ShowResolutionTag": {
            "type": "boolean"
          },
          "ShowRuntimeTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowSourceTag": {
            "type": "boolean"
          },
          "ShowSpecialFormatTag": {
            "type": "boolean"
          },
          "ShowVersionsTag": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "ShowVideoCodecTag": {
            "type": "boolean"
          },
          "ShowWatchProgress": {
            "type": "boolean"
          },
          "SourceTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "SpecialFormatTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "StatusTagsDirectPlay": {
            "type": "boolean"
          },
          "StatusTagsEnabled": {
            "type": "boolean"
          },
          "StatusTagsJustAdded": {
            "type": "boolean"
          },
          "StatusTagsLeaving": {
            "type": "boolean"
          },
          "StatusTagsMilestones": {
            "type": "boolean"
          },
          "StatusTagsNewRelease": {
            "type": "boolean"
          },
          "StatusTagsPosition": {
            "type": "string"
          },
          "StatusTagsScenes": {
            "type": "boolean"
          },
          "StatusTagsSchedule": {
            "type": "boolean"
          },
          "StatusTagsSeriesStatus": {
            "type": "boolean"
          },
          "StatusTagsTrending": {
            "type": "boolean"
          },
          "SubtitleHorizontalPosition": {
            "type": "integer"
          },
          "SubtitleSyncButtonEnabled": {
            "type": "boolean"
          },
          "SubtitleVerticalPosition": {
            "type": "integer"
          },
          "TagEdgeSpacing": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGap": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGroupCaps": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupCaps"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGroupOrder": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagGroupScopes": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagGroupScopes"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagKindLooks": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagKindLook"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLabelDensity": {
            "type": "string"
          },
          "TagLayout": {
            "type": "string"
          },
          "TagLayoutLocks": {
            "anyOf": [
              {
                "type": "object",
                "additionalProperties": {
                  "$ref": "#/$defs/TagLayoutLock"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLayoutSettingsVersion": {
            "type": "integer"
          },
          "TagLayouts": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagLayoutProfiles"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagLookRules": {
            "anyOf": [
              {
                "type": "array",
                "items": {
                  "$ref": "#/$defs/TagLookRule"
                }
              },
              {
                "type": "null"
              }
            ]
          },
          "TagScale": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagShapeOverrides": {
            "anyOf": [
              {
                "$ref": "#/$defs/TagShapeOverrides"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagStylePreset": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "TagsHideOnHover": {
            "type": "boolean"
          },
          "UseNativePosterTags": {
            "anyOf": [
              {
                "type": "boolean"
              },
              {
                "type": "null"
              }
            ]
          },
          "UsingCustomColors": {
            "type": "boolean"
          },
          "VersionsTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "VideoCodecTagOrder": {
            "anyOf": [
              {
                "type": "integer"
              },
              {
                "type": "null"
              }
            ]
          },
          "WatchProgressMode": {
            "type": "string"
          },
          "WatchProgressTimeFormat": {
            "type": "string"
          }
        },
        "required": [
          "AgeRatingTagsEnabled",
          "AgeRatingTagsPosition",
          "AspectRatioTagOrder",
          "AudioInfoTagOrder",
          "AutoPauseEnabled",
          "AutoPipEnabled",
          "AutoResumeEnabled",
          "AutoSkipCommercial",
          "AutoSkipIntro",
          "AutoSkipOutro",
          "AutoSkipPreview",
          "AutoSkipRecap",
          "AwardsTagsEnabled",
          "AwardsTagsPosition",
          "BitrateTagOrder",
          "CalendarDefaultViewMode",
          "CalendarDisplayMode",
          "ContentWarningsExpanded",
          "CustomSubtitleBgColor",
          "CustomSubtitleTextColor",
          "CustomTagsEnabled",
          "CustomTagsPosition",
          "DisableCustomSubtitleStyles",
          "DisplayLanguage",
          "DynamicRangeTagOrder",
          "EditionTagOrder",
          "FrameRateTagOrder",
          "GenreTagsEnabled",
          "GenreTagsPosition",
          "ItemBitrateMode",
          "JumpBackButtonEnabled",
          "LanguageTagsCountBadge",
          "LanguageTagsEnabled",
          "LanguageTagsPosition",
          "LanguageTagsPriority",
          "LanguageTagsPriorityStrict",
          "LanguageTagsShowAudio",
          "LanguageTagsShowSubtitles",
          "LanguageTagsStyle",
          "LastOpenedTab",
          "LogoTagsEnabled",
          "LogoTagsPosition",
          "LongPress2xEnabled",
          "NativePosterDateLocale",
          "NativePosterTimeZone",
          "PauseScreenDelaySeconds",
          "PauseScreenEnabled",
          "PeopleTagsEnabled",
          "PipButtonEnabled",
          "QualityAudioDisplayMode",
          "QualityHdrDisplayMode",
          "QualityHideSdr",
          "QualityMinimumResolution",
          "QualityTagsEnabled",
          "QualityTagsPosition",
          "QualityTagsPreferredAudioLanguage",
          "QualityVideoCodecDisplayMode",
          "RandomButtonEnabled",
          "RandomIncludeMovies",
          "RandomIncludeShows",
          "RandomScopeCurrentContainer",
          "RandomSourceId",
          "RandomUnwatchedOnly",
          "RatingTagsColorByScore",
          "RatingTagsEnabled",
          "RatingTagsMinScore",
          "RatingTagsOnContinueWatching",
          "RatingTagsOnEpisodes",
          "RatingTagsOnMovies",
          "RatingTagsOnNextUp",
          "RatingTagsOnSeasons",
          "RatingTagsOnSeries",
          "RatingTagsPosition",
          "RatingTagsShowCommunity",
          "RatingTagsShowCritic",
          "RatingTagsSources",
          "RemoveContinueWatchingEnabled",
          "RequestsStatusBadgeEnabled",
          "ResolutionTagOrder",
          "ReviewsExpandedByDefault",
          "RuntimeTagOrder",
          "SelectedFontFamilyPresetIndex",
          "SelectedFontSizePresetIndex",
          "SelectedStylePresetIndex",
          "SelectedTextEffectPresetIndex",
          "SeriesQualityAggregation",
          "ShowAspectRatioTag",
          "ShowAudioInfoTag",
          "ShowAudioLanguages",
          "ShowBitrateTag",
          "ShowDynamicRangeTag",
          "ShowEditionTag",
          "ShowFileSizes",
          "ShowFrameRateTag",
          "ShowItemBitrate",
          "ShowLowQualitySourceTag",
          "ShowRatingInPlayer",
          "ShowResolutionTag",
          "ShowRuntimeTag",
          "ShowSourceTag",
          "ShowSpecialFormatTag",
          "ShowVersionsTag",
          "ShowVideoCodecTag",
          "ShowWatchProgress",
          "SourceTagOrder",
          "SpecialFormatTagOrder",
          "StatusTagsDirectPlay",
          "StatusTagsEnabled",
          "StatusTagsJustAdded",
          "StatusTagsLeaving",
          "StatusTagsMilestones",
          "StatusTagsNewRelease",
          "StatusTagsPosition",
          "StatusTagsScenes",
          "StatusTagsSchedule",
          "StatusTagsSeriesStatus",
          "StatusTagsTrending",
          "SubtitleHorizontalPosition",
          "SubtitleSyncButtonEnabled",
          "SubtitleVerticalPosition",
          "TagEdgeSpacing",
          "TagGap",
          "TagGroupCaps",
          "TagGroupOrder",
          "TagGroupScopes",
          "TagKindLooks",
          "TagLabelDensity",
          "TagLayout",
          "TagLayoutLocks",
          "TagLayoutSettingsVersion",
          "TagLayouts",
          "TagLookRules",
          "TagScale",
          "TagShapeOverrides",
          "TagStylePreset",
          "TagsHideOnHover",
          "UseNativePosterTags",
          "UsingCustomColors",
          "VersionsTagOrder",
          "VideoCodecTagOrder",
          "WatchProgressMode",
          "WatchProgressTimeFormat"
        ],
        "additionalProperties": false
      },
      "RevisionedSettingsRequest": {
        "type": "object",
        "properties": {
          "Revision": {
            "type": "string"
          },
          "Settings": {
            "$ref": "#/$defs/JellyfinEnhancedUserSettings"
          }
        },
        "required": [
          "Revision",
          "Settings"
        ],
        "additionalProperties": false
      },
      "SettingsSaveReceipt": {
        "type": "object",
        "properties": {
          "Revision": {
            "type": "string"
          }
        },
        "required": [
          "Revision"
        ],
        "additionalProperties": false
      },
      "BookmarkOperation": {
        "type": "object",
        "properties": {
          "ExpectedItemId": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Fields": true,
          "Id": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          },
          "Kind": {
            "type": "string"
          },
          "Offset": {
            "anyOf": [
              {
                "type": "number"
              },
              {
                "type": "null"
              }
            ]
          },
          "SourceId": {
            "anyOf": [
              {
                "type": "string"
              },
              {
                "type": "null"
              }
            ]
          }
        },
        "required": [
          "ExpectedItemId",
          "Fields",
          "Id",
          "Kind",
          "Offset",
          "SourceId"
        ],
        "additionalProperties": false
      },
      "BookmarkMutationRequest": {
        "type": "object",
        "properties": {
          "Operations": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/BookmarkOperation"
            }
          },
          "Revision": {
            "type": "string"
          }
        },
        "required": [
          "Operations",
          "Revision"
        ],
        "additionalProperties": false
      },
      "BookmarkSaveReceipt": {
        "type": "object",
        "properties": {
          "Revision": {
            "type": "string"
          }
        },
        "required": [
          "Revision"
        ],
        "additionalProperties": false
      }
    }
  };

  // client/src/contracts/validate.ts
  function validateSchema(value, schema, definitions) {
    const ancestors = /* @__PURE__ */ new Set();
    function json(value2, depth) {
      if (depth > 100) return false;
      if (value2 === null || typeof value2 === "string" || typeof value2 === "boolean") return true;
      if (typeof value2 === "number") return Number.isFinite(value2);
      if (typeof value2 !== "object" || ancestors.has(value2)) return false;
      ancestors.add(value2);
      const valid = Array.isArray(value2) ? value2.every((child) => json(child, depth + 1)) : Object.prototype.toString.call(value2) === "[object Object]" && Object.values(value2).every((child) => json(child, depth + 1));
      ancestors.delete(value2);
      return valid;
    }
    function matches(value2, rule, depth) {
      if (depth > 100) return false;
      if (typeof rule === "boolean") return rule;
      if (rule.$ref !== void 0) {
        const prefix = "#/$defs/";
        const target = rule.$ref.startsWith(prefix) ? definitions[rule.$ref.slice(prefix.length)] : void 0;
        return target !== void 0 && matches(value2, target, depth + 1);
      }
      if (rule.anyOf !== void 0) return rule.anyOf.some((option) => matches(value2, option, depth + 1));
      switch (rule.type) {
        case "null":
          return value2 === null;
        case "string":
          return typeof value2 === "string";
        case "boolean":
          return typeof value2 === "boolean";
        case "number":
          return typeof value2 === "number" && Number.isFinite(value2);
        case "integer":
          return typeof value2 === "number" && Number.isInteger(value2);
        case "array":
          return Array.isArray(value2) && rule.items !== void 0 && value2.every((item) => matches(item, rule.items, depth + 1));
        case "object": {
          if (value2 === null || typeof value2 !== "object" || Array.isArray(value2)) return false;
          if (rule.required?.some((key) => !Object.prototype.hasOwnProperty.call(value2, key))) return false;
          return Object.entries(value2).every(([key, child]) => {
            const property = rule.properties && Object.prototype.hasOwnProperty.call(rule.properties, key) ? rule.properties[key] : void 0;
            return matches(child, property ?? rule.additionalProperties ?? true, depth + 1);
          });
        }
        default:
          return false;
      }
    }
    return json(value, 0) && matches(value, schema, 0);
  }

  // client/src/contracts/bootstrap.ts
  function normalizeUserId(value) {
    if (!/^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(value)) {
      throw new Error("Invalid bootstrap user identity");
    }
    return value.replace(/-/g, "").toLowerCase();
  }
  function isBootstrap(value) {
    return validateSchema(value, bootstrapSchema, bootstrapSchema.$defs);
  }
  function parseBootstrap(value, expectedUserId, isAdmin) {
    if (!isBootstrap(value)) throw new Error("Invalid bootstrap transport");
    if (!value.Version.trim()) throw new Error("Missing bootstrap version");
    if (normalizeUserId(value.UserId) !== normalizeUserId(expectedUserId)) throw new Error("Bootstrap response is for a different user");
    if (!isAdmin && value.PrivateConfig !== null) throw new Error("Private bootstrap config for a non-administrator");
    if (value.UserSettings.Settings !== null && value.UserSettings.Settings.IsAdmin !== isAdmin) {
      throw new Error("Bootstrap administrator identity mismatch");
    }
    if (value.UserSettings.BookmarkSnapshot != null) parseBookmarkDocument(value.UserSettings.BookmarkSnapshot);
    return value;
  }
  function isSettingsDocument(value) {
    return validateSchema(value, bootstrapSchema.$defs.RevisionedSettingsResponse, bootstrapSchema.$defs);
  }
  function parseSettingsDocument(value, isAdmin) {
    if (!isSettingsDocument(value) || !value.Revision || value.Settings.IsAdmin !== isAdmin)
      throw new Error("Invalid settings transport or administrator identity");
    return value;
  }
  function isBookmarkDocument(value) {
    return validateSchema(value, bootstrapSchema.$defs.BookmarkDocumentResponse, bootstrapSchema.$defs);
  }
  function parseBookmarkDocument(value) {
    if (!isBookmarkDocument(value) || !value.Revision) throw new Error("Invalid bookmark transport");
    const document = JSON.parse(value.Document);
    if (!document || typeof document !== "object" || Array.isArray(document)) throw new Error("Invalid bookmark document");
    const maps = Object.entries(document).filter(([key]) => key.toLowerCase() === "bookmarks");
    if (maps.length > 1) throw new Error("Ambiguous bookmark document");
    const records = maps[0]?.[1];
    if (maps.length && (!records || typeof records !== "object" || Array.isArray(records))) throw new Error("Invalid bookmark records");
    return value;
  }

  // client/src/contracts/bootstrap-entry.ts
  Object.defineProperty(window, "__JE_BOOTSTRAP_CONTRACT__", {
    value: Object.freeze({ parseBootstrap, parseSettingsDocument, parseBookmarkDocument }),
    configurable: true
  });
})();
})();
//# sourceMappingURL=bootstrap.js.map
