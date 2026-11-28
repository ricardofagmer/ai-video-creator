/*
 * The issue shape of the HyperFrames composition folder lint (SPEC 0008 sections 4.3 and 5.4).
 * `at` names the property, the file path or the field the issue is about; messages are English
 * for the api's validation error and never carry a variable value.
 */

export type TemplateIssueCode =
  // Composition folder (templateFolderIssues)
  | 'folder-index-missing'
  | 'folder-too-many-files'
  | 'folder-path-invalid'
  | 'folder-hidden-segment'
  | 'folder-symlink'
  | 'folder-not-a-file'
  | 'folder-extension-not-allowed'
  | 'folder-text-unreadable'
  | 'folder-reference-scheme'
  | 'folder-reference-protocol-relative'
  | 'folder-reference-absolute'
  | 'folder-reference-parent'
  | 'folder-timeline-marker-missing';

export interface TemplateIssue {
  code: TemplateIssueCode;
  /** Property name, relative file path or details field; null for the whole object. */
  at: string | null;
  message: string;
}

export function templateIssue(code: TemplateIssueCode, at: string | null, message: string): TemplateIssue {
  return { code, at, message };
}
