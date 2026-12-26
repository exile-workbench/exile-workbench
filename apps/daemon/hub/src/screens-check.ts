// checkScreens (S14 R10): the registered screen ids and the SCREENS keys must be one set; each id on one side only is named.
import type { Result } from '@exile-workbench/contracts';

export const checkScreens = (
  registered: readonly string[],
  components: readonly string[],
): Result<undefined, string> => {
  const noComponent = registered.filter((id) => !components.includes(id));
  const noRegistration = components.filter((id) => !registered.includes(id));
  const problems = [
    ...noComponent.map((id) => `screen ${id} is registered but has no SCREENS entry`),
    ...noRegistration.map((id) => `SCREENS entry ${id} has no registered screen`),
  ];
  return problems.length === 0
    ? { ok: true, value: undefined }
    : { ok: false, error: problems.join('; ') };
};
