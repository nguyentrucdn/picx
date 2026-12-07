/** Whether the Library shows one photo (the best pick) per group of similar photos; remembered on this computer. */
const KEY = 'picx.groupSimilar'
// The store reads this as it loads, also in unit tests, where there is no localStorage.
const storage = (): Storage | undefined => (typeof window === 'undefined' ? undefined : window.localStorage)

export const loadGroupSimilar = (): boolean => storage()?.getItem(KEY) !== 'off'
export const saveGroupSimilar = (on: boolean): void => storage()?.setItem(KEY, on ? 'on' : 'off')
