export function operationPreviewRoute(operation: {
  specId: string;
  method: string;
  path: string;
}): string | null;

export function operationSearchRoute(specPath: string): string | null;
