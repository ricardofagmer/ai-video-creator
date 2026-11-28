import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generatedCompositionFiles, templateFolderIssues, type GeneratedCompositionInput, type TemplateIssue } from '@studio/shared/hyperframes';

export { resolveLook, type GeneratedSceneText } from '@studio/shared/hyperframes';

/** Writes the studio composition into `directory` and returns the self-contained lint's issues (empty when it may render). */
export async function writeGeneratedComposition(directory: string, input: GeneratedCompositionInput): Promise<readonly TemplateIssue[]> {
  const files = generatedCompositionFiles(input);
  const issues = templateFolderIssues(files.map((file) => ({ path: file.path, type: 'file' as const, text: file.text })));
  if (issues.length > 0) return issues;
  await mkdir(directory, { recursive: true });
  for (const file of files) await writeFile(join(directory, file.path), file.text, { mode: 0o600 });
  return [];
}
