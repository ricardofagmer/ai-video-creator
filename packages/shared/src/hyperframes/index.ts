/**
 * HyperFrames protocol (SPEC 0008 sections 4.2 to 4.5 and 5.3, `@studio/shared/hyperframes`):
 * constants, the three file schemas of `<data home>/hyperframes/`, the composition folder lint
 * `templateFolderIssues`, the studio-generated composition, `engineState` and `hyperframesPaths`. Browser-safe: nothing here imports a Node
 * module, reads a file, starts a process or makes a request. The Node-only file helpers are
 * `@studio/shared/hyperframes/files`.
 */
export * from './constants';
export * from './engine-files';
export * from './engine-state';
export * from './generated-composition';
export * from './paths';
export * from './template-folder';
export * from './template-issues';
