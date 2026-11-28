/** What a target answered a webmention about a post with. */
export interface TargetAnswer {
  readonly target: string;
  readonly copy?: string | undefined;
}

export interface CopyRuleInputs {
  /** Each version's selected target URLs, as that version had them: a URL can follow the post's language. */
  readonly targetsAnyVersionSelected: ReadonlySet<string>;
  /** Empty when nobody can read the post. */
  readonly targetsTheReadableVersionSelects: ReadonlySet<string>;
  readonly copyEachTargetMadeBefore: ReadonlyMap<string, string | null>;
  readonly answers: readonly TargetAnswer[];
  readonly permalinkMoved: boolean;
}

export interface CopyChanges {
  /** Only the targets whose copy changed. */
  readonly copyByTarget: ReadonlyMap<string, string | null>;
  readonly dropped: ReadonlySet<string>;
  readonly added: readonly string[];
}

/**
 * A selected target's new copy replaces its old one. A target only an earlier
 * version selected, a post nobody can read, and a copy of an old permalink
 * keep no copy.
 */
export function copyChanges(inputs: CopyRuleInputs): CopyChanges {
  const copyByTarget = new Map<string, string | null>();
  const dropped = new Set<string>();
  const added: string[] = [];
  for (const { target, copy } of inputs.answers) {
    if (!inputs.targetsAnyVersionSelected.has(target)) continue;
    const before = inputs.copyEachTargetMadeBefore.get(target) ?? null;
    const stillOfThisPermalink = inputs.permalinkMoved ? null : before;
    const kept = inputs.targetsTheReadableVersionSelects.has(target)
      ? (copy ?? stillOfThisPermalink)
      : null;
    if (kept === before) continue;
    if (before !== null) dropped.add(before);
    if (kept !== null) added.push(kept);
    copyByTarget.set(target, kept);
  }
  return { copyByTarget, dropped, added };
}

/** A copy no target made, such as one listed by hand, stays. */
export function syndicationListAfter(listed: readonly string[], changes: CopyChanges): string[] {
  return [...new Set([...listed.filter((url) => !changes.dropped.has(url)), ...changes.added])];
}
