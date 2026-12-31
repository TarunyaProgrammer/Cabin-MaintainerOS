/** Readable message without the wrapper Electron adds to errors thrown in the main process. */
export const errorMessage = (err: unknown): string => {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const message = raw.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '').trim();
  return message || 'Something went wrong.';
};

export const isNotFoundError = (message: string): boolean => /^(pull request )?not found\b/i.test(message);
