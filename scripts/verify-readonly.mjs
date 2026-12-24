/** Guards the promise that this extension can only read. Runs as part of `npm test`. */

const REQUIRED_SCOPES = ['vso.build', 'vso.agentpools'];

const FORBIDDEN = [
  { label: 'file deletion call', pattern: /\b(?:rm|rmdir|unlink|truncate)(?:Sync)?\s*\(/ },
  { label: 'file deletion import', pattern: /import\s*\{[^}]*\b(?:rm|rmdir|unlink|truncate)(?:Sync)?\b/ },
  { label: 'deletion shell command', pattern: /Remove-Item|\brm -/ },
  { label: 'write request', pattern: /['"`](?:POST|PUT|PATCH|DELETE)['"`]/ },
];

export function findViolations(files) {
  return files.flatMap((file) =>
    FORBIDDEN.filter((rule) => rule.pattern.test(file.text)).map((rule) => `${file.path}: ${rule.label}`)
  );
}

export function checkScopes(manifest) {
  const scopes = manifest.scopes ?? [];
  return [
    ...scopes.filter((s) => !REQUIRED_SCOPES.includes(s)).map((s) => `unexpected scope ${s}`),
    ...REQUIRED_SCOPES.filter((s) => !scopes.includes(s)).map((s) => `missing scope ${s}`),
  ];
}
