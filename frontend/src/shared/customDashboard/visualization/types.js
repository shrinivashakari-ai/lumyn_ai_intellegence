/**
 * Shared contracts for the Visualization Registry (Phase 0.5 / Phase 1).
 * JSDoc is the single source of truth until the package adopts TypeScript.
 *
 * @typedef {'chart' | 'floor'} VisualizationFamily
 *
 * @typedef {'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'bubble' | 'floor_plan_playback'} VisualizationId
 *
 * @typedef {'dashboard' | 'custom'} FilterSourceValue
 *
 * @typedef {object} CapabilityDefinition
 * @property {boolean} multiMetric
 * @property {boolean} supportsTimeFilterSource
 * @property {boolean} supportsAreaFilterSource
 * @property {boolean} supportsRanking
 * @property {string[]} [rankingModes]
 * @property {boolean} requiresFloor
 * @property {boolean} playback
 * @property {boolean} placeholder  — true when viz is registered but not product-ready
 *
 * @typedef {object} CompatibilityDefinition
 * @property {string[]} datasets  — semantic dataset keys; empty for floor family
 * @property {string} [metricsNote]
 * @property {string[]} dimensions
 * @property {{ time: boolean, area: boolean }} filterSources
 * @property {boolean} preview
 * @property {boolean} runtime
 * @property {boolean} persistence
 *
 * @typedef {object} BuilderFieldDescriptor
 * @property {string} [id]
 * @property {string} [fieldId]  — resolves via FIELD_DEFINITIONS
 * @property {string} [key]
 * @property {string} [label]
 * @property {boolean} [required]
 * @property {boolean} [hidden]
 * @property {string} [component]  — atom id for later DynamicConfigForm
 * @property {object} [props]
 * @property {(draft: object, metadata?: object|null) => boolean} [visibleWhen]
 *
 * @typedef {object} BuilderSchema
 * @property {Array<string|BuilderFieldDescriptor>} fields
 * @property {string[]} [order]
 * @property {object} [defaults]
 * @property {string[]} [validationRefs]
 * @property {(draft: object, metadata?: object|null) => Array<string|BuilderFieldDescriptor>} [resolveFields]
 *
 * @typedef {object} ValidationResult
 * @property {boolean} valid
 * @property {string[]} errors
 * @property {string[]} [warnings]
 *
 * @typedef {object} PersistenceAdapter
 * @property {(draft: object, metadata?: object|null) => object} toPersist
 * @property {(widget: object, metadata?: object|null) => object} fromPersist
 *
 * @typedef {object} RuntimeAdapter
 * @property {string} [loaderKey]
 * @property {string} [rendererKey]
 * @property {boolean} [ready]
 *
 * @typedef {object} PreviewAdapter
 * @property {string} [loaderKey]
 * @property {string} [rendererKey]
 * @property {boolean} [ready]
 *
 * @typedef {object} BuilderAdapter
 * @property {BuilderSchema} schema
 * @property {(category?: string) => object} [createDefaults]
 *
 * @typedef {object} VisualizationDefinition
 * @property {VisualizationId|string} id
 * @property {VisualizationFamily} family
 * @property {string} label
 * @property {string} description
 * @property {string} [icon]
 * @property {string[]} supportedDatasets
 * @property {number} version
 * @property {CapabilityDefinition} capabilities
 * @property {CompatibilityDefinition} compatibility
 * @property {BuilderAdapter} builder
 * @property {(draft: object, metadata?: object|null) => ValidationResult} validator
 * @property {PreviewAdapter} preview
 * @property {PersistenceAdapter} persistence
 * @property {RuntimeAdapter} runtime
 * @property {'semantic_query' | 'floor_playback_frames' | 'none'} backend
 */

export {};
