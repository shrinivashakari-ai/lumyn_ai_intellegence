/**
 * Builder foundation barrel (Phase 2).
 */

export { BuilderFieldIds } from './fields/fieldIds';
export {
  FIELD_DEFINITIONS,
  resolveFieldDefinition,
  expandSchemaFields,
} from './fields/fieldDefinitions';
export {
  getSchemaFields,
  resolveVisibleFields,
  resolveRequiredFields,
  resolveSchemaDefaults,
} from './builderSchema';
export {
  builderStateToDraft,
  applyDraftToBuilderState,
  createEmptyDraft,
} from './draftModel';
export { builderMetadata } from './metadata';
