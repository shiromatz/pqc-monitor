// Change only when the disclosure or the authorized data use changes.
export const consentVersion = 1
export type Scope = 'manual' | 'automatic'

export function preferences(saved:Record<string,unknown>) {
  const {scope,enabled,manual} = saved
  if (saved.consentVersion !== consentVersion || (scope !== 'manual' && scope !== 'automatic') ||
      typeof enabled !== 'boolean' || typeof manual !== 'boolean' || (scope === 'manual' && !manual))
    return undefined
  return {scope:scope as Scope, enabled, manual}
}
