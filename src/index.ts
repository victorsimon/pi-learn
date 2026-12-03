import { Type } from 'typebox';
import { realpathSync } from 'node:fs';
import { getAgentDir, hasTrustRequiringProjectResources, ProjectTrustStore, withFileMutationQueue, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Text } from '@earendil-works/pi-tui';
import { LearnStore, checkText, hash, preview, projectRoot, type ProposalInput, type Source } from './store.ts';
import { boundedRows, conversation, evidenceEntry, parseReview, REVIEW_PROMPT } from './review.ts';

export default function learnExtension(pi: ExtensionAPI): void {
  let store: LearnStore | undefined;
  let memory = '';
  let turns = 0;
  let auto = true;
  let autoApprove = false;
  let generation = 0;
  let checkpoint: string | null = null;
  let review: { controller: AbortController; promise: Promise<void> } | undefined;
  const confirmations = new Set<AbortController>();

  const notify = (ctx: ExtensionContext, text: string, type: 'info' | 'warning' | 'error' = 'info') => {
    if (ctx.hasUI) ctx.ui.notify(text, type);
  };
  const cancel = () => {
    generation++;
    review?.controller.abort();
    for (const controller of confirmations) controller.abort();
  };
  const projectTrusted = (ctx: ExtensionContext) => {
    if (!ctx.isProjectTrusted()) return false;
    const root = projectRoot(ctx.cwd);
    const saved = new ProjectTrustStore(getAgentDir()).get(root);
    if (saved !== null) return saved;
    // Pi can implicitly trust a resource-free nested cwd; that does not approve ancestor files.
    return realpathSync(ctx.cwd) === root && hasTrustRequiringProjectResources(root);
  };
  const currentStore = (ctx: ExtensionContext) => store ?? new LearnStore(getAgentDir(), ctx.cwd, projectTrusted(ctx));
  const sourceRows = (ctx: ExtensionContext) => conversation(ctx.sessionManager.getBranch());
  const restoreCheckpoint = (ctx: ExtensionContext) => {
    checkpoint = null;
    auto = true;
    autoApprove = false;
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type === 'custom' && entry.customType === 'learn-auto') {
        const data = entry.data as { enabled?: boolean } | undefined;
        if (typeof data?.enabled === 'boolean') auto = data.enabled;
      }
      if (entry.type === 'custom' && entry.customType === 'learn-approval') {
        const data = entry.data as { automatic?: boolean } | undefined;
        if (typeof data?.automatic === 'boolean') autoApprove = data.automatic;
      }
      if (entry.type === 'custom' && entry.customType === 'learn-checkpoint') {
        const data = entry.data as { entry?: string } | undefined;
        if (data?.entry) checkpoint = data.entry;
      }
    }
  };
  const report = (text: string) => pi.appendEntry('learn-report', { text });
  const stageLearning = async (ctx: ExtensionContext, input: ProposalInput, source: Source, signal?: AbortSignal, captured = generation) => {
    const automatic = autoApprove;
    const assertActive = () => {
      signal?.throwIfAborted();
      if (generation !== captured) throw new Error('Session or approval policy changed; learning cancelled.');
    };
    assertActive();
    const current = currentStore(ctx);
    const save = () => {
      assertActive();
      const proposal = current.stage(input, source);
      return automatic ? current.apply(proposal.id, hash(JSON.stringify(proposal))) : proposal;
    };
    if (!automatic) return save();
    // Queue staging too: parallel memories must build on the latest file, not the same snapshot.
    const applied = await withFileMutationQueue(current.target(input, true), async () => save());
    if (generation === captured) notify(ctx, `Learn: auto-applied ${applied.id}. /learn diff ${applied.id}; /learn undo ${applied.id}. Use /reload to load saved memory and skills.`);
    return applied;
  };

  pi.registerEntryRenderer('learn-report', (entry) => {
    const text = (entry.data as { text: string }).text;
    return new Text(text, 1, 1);
  });

  pi.on('session_start', (_event, ctx) => {
    cancel();
    turns = 0;
    store = new LearnStore(getAgentDir(), ctx.cwd, projectTrusted(ctx));
    restoreCheckpoint(ctx);
    try { memory = store.memorySnapshot(); }
    catch (error) { memory = ''; notify(ctx, `Learn: memory not loaded: ${String(error)}`, 'warning'); }
    notify(ctx, `Learn: ${autoApprove ? 'automatic approval for memory and skills' : 'manual approval required'}. Auto-review ${auto ? 'on (every 10 interactive requests)' : 'off'}; /learn approval auto|manual changes approval.`, autoApprove ? 'warning' : 'info');
  });

  pi.on('resources_discover', (_event, ctx) => {
    try {
      const directory = currentStore(ctx).projectSkillsDirectory();
      return { skillPaths: directory ? [directory] : [] };
    } catch (error) { notify(ctx, `Learn: project skills not loaded: ${String(error)}`, 'warning'); }
  });

  pi.on('session_tree', (_event, ctx) => { cancel(); restoreCheckpoint(ctx); turns = 0; });
  pi.on('session_shutdown', () => { cancel(); });
  pi.on('before_agent_start', (event) => {
    cancel();
    if (event.messageType === 'user') turns++;
    event.systemPromptOptions.sections ??= {};
    event.systemPromptOptions.sections.learn_policy = autoApprove
      ? 'Learn automatic approval is enabled by the user for memory and skills. Valid proposals are saved immediately; /reload loads saved memory and skills.'
      : 'Learn manual approval is required. Proposals remain pending until the user runs /learn approve ID.';
    if (memory) event.systemPromptOptions.sections.learn_memory = memory;
    else delete event.systemPromptOptions.sections.learn_memory;
  });

  pi.registerTool({
    name: 'learn',
    label: 'Propose learning',
    description: 'Stage ONE durable fact or learned workflow. Requires human approval by default; saves automatically when the user enables automatic approval. Memory appends one fact; skills provide a complete body. Existing skills require previous=the exact full SKILL.md read from disk. Does not modify installed/user-authored skills outside the reserved learned directory.',
    promptSnippet: 'Propose durable memory or reusable skills under the user-selected approval policy',
    promptGuidelines: [
      'Use learn only for grounded durable facts, explicit standing preferences or verified reusable procedures; nothing to learn is fine.',
      'Use learn with project scope for repository-specific facts and procedures. Never put credentials or sensitive personal data in learn.',
      'Only the user may select the learn approval policy; never enable automatic approval yourself.',
      'Use learn rather than write/edit/bash to persist memory or learned skills; never bypass its approval gate. This restriction governs persisting learning, not user-authorized development of this extension, including changes to its approval policy.',
    ],
    parameters: Type.Object({
      kind: Type.Unsafe<ProposalInput['kind']>({ type: 'string', enum: ['memory', 'skill'] }),
      scope: Type.Unsafe<ProposalInput['scope']>({ type: 'string', enum: ['global', 'project'] }),
      name: Type.String({ description: 'memory or user for facts; a lowercase hyphenated slug for a skill (stored as learned-<name>).', maxLength: 48 }),
      content: Type.String({ description: 'One memory fact, or the FULL skill Markdown body without frontmatter.', minLength: 1, maxLength: 12_000 }),
      reason: Type.String({ minLength: 1, maxLength: 1_000 }),
      evidence: Type.String({ description: 'Exact short quote from this conversation supporting the learning.', minLength: 12, maxLength: 1_000 }),
      description: Type.Optional(Type.String({ description: 'Required for a skill: when to use it.', maxLength: 1_024 })),
      previous: Type.Optional(Type.String({ description: 'Required to update a learned skill: exact complete existing SKILL.md, including frontmatter.', maxLength: 16_000 })),
    }, { additionalProperties: false }),
    async execute(_id, params, signal, _update, ctx) {
      signal?.throwIfAborted();
      const rows = sourceRows(ctx);
      const entry = evidenceEntry(rows, params.evidence);
      const proposal = await stageLearning(ctx, params, { session: ctx.sessionManager.getSessionId(), entry, origin: 'tool' }, signal);
      if (proposal.state !== 'applied') notify(ctx, `Learn: proposal ${proposal.id}. /learn diff ${proposal.id}`);
      return {
        content: [{ type: 'text', text: proposal.state === 'applied'
          ? `Auto-applied ${proposal.id} under the user-selected policy. /learn diff ${proposal.id}; /learn undo ${proposal.id}. Use /reload to load saved memory and skills. Do not repeat this learning.`
          : `Proposed ${proposal.id}; NOT applied. Human review: /learn diff ${proposal.id}, then /learn approve ${proposal.id}. Do not repeat the same proposal or apply it using another tool.` }],
        details: { id: proposal.id, state: proposal.state },
      };
    },
  });

  const runReview = (ctx: ExtensionContext): Promise<void> => {
    if (review) return review.promise;
    if (!ctx.model) { notify(ctx, 'Learn: no active model for review.', 'warning'); return Promise.resolve(); }
    const captured = generation;
    const current = currentStore(ctx);
    const branch = ctx.sessionManager.getBranch();
    const cursor = checkpoint ? branch.findIndex(entry => entry.id === checkpoint) : -1;
    const rows = boundedRows(conversation(branch.slice(cursor + 1)));
    if (!rows.length) { notify(ctx, 'Learn: no new eligible conversation text.'); return Promise.resolve(); }
    const controller = new AbortController();
    const session = ctx.sessionManager.getSessionId();
    const model = ctx.model;
    const task = { controller, promise: Promise.resolve() };
    review = task;
    task.promise = (async () => {
      const timer = setTimeout(() => controller.abort(), 60_000);
      try {
        const allSkills = current.skills();
        let remaining = 16_000;
        const skills = allSkills.filter(skill => {
          const size = JSON.stringify(skill).length;
          if (size > remaining) return false;
          remaining -= size;
          return true;
        });
        const recalled = current.memorySnapshot();
        checkText(recalled);
        const payload = JSON.stringify({ projectTrusted: current.trusted, conversation: rows, memory: recalled, learnedSkills: skills });
        notify(ctx, 'Learn: reviewing recent conversation (same model, no tools).');
        const response = await ctx.modelRegistry.streamSimple(model, {
          systemPrompt: REVIEW_PROMPT,
          messages: [{ role: 'user', content: payload, timestamp: Date.now() }],
        }, { signal: controller.signal, maxTokens: 4_000, reasoning: 'low' }).result();
        if (controller.signal.aborted || generation !== captured) return;
        if (response.stopReason === 'error' || response.stopReason === 'aborted' || response.stopReason === 'length') {
          throw new Error('Review did not finish successfully; nothing accepted.');
        }
        const text = response.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
        const proposals = parseReview(text);
        let staged = 0;
        let applied = 0;
        for (const input of proposals) {
          const entry = evidenceEntry(rows, input.evidence);
          // The reviewer can only rewrite versions it actually received, never a newer disk copy.
          const previous = skills.find(skill => skill.scope === input.scope && skill.name === input.name)?.previous;
          const proposal = await stageLearning(ctx, { ...input, previous: input.kind === 'skill' ? previous : undefined }, { session, entry, origin: 'review' }, controller.signal, captured);
          staged++;
          if (proposal.state === 'applied') applied++;
        }
        if (controller.signal.aborted || generation !== captured) return;
        checkpoint = branch.at(-1)?.id ?? null;
        if (checkpoint) pi.appendEntry('learn-checkpoint', { entry: checkpoint });
        pi.appendEntry('learn-review-usage', { provider: model.provider, model: model.id, usage: response.usage, staged, applied });
        notify(ctx, staged ? `Learn: ${applied} auto-applied; ${staged - applied} pending. /learn pending; /reload loads saved memory and skills.` : 'Learn: nothing new to save.');
      } catch (error) {
        if (!controller.signal.aborted && generation === captured) notify(ctx, `Learn review failed: ${String(error)}`, 'warning');
      } finally {
        clearTimeout(timer);
        if (review === task) review = undefined;
      }
    })();
    return task.promise;
  };

  pi.on('agent_settled', (event, ctx) => {
    if (!event.aborted && auto && turns >= 10 && ctx.mode === 'tui') {
      turns = 0;
      void runReview(ctx);
    }
  });

  pi.registerCommand('learn', {
    description: 'Learning: pending | diff ID | approve ID | reject ID | undo ID | review | auto on/off | approval auto/manual',
    getArgumentCompletions(prefix) {
      return ['pending', 'diff', 'approve', 'reject', 'undo', 'review', 'auto on', 'auto off', 'approval auto', 'approval manual']
        .filter(value => value.startsWith(prefix)).map(value => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const commandGeneration = generation;
      try {
        const [action = 'pending', id, extra] = args.trim().split(/\s+/).filter(Boolean);
        if (extra) throw new Error('Too many arguments.');
        if (action === 'approval') {
          if (id !== 'auto' && id !== 'manual') throw new Error('Use /learn approval auto|manual.');
          cancel();
          autoApprove = id === 'auto';
          pi.appendEntry('learn-approval', { automatic: autoApprove });
          notify(ctx, autoApprove
            ? 'Learn: new memory and skill proposals will be saved without confirmation. This can persist incorrect or malicious instructions. Existing pending proposals are unchanged. /learn approval manual disables it.'
            : 'Learn: manual approval required for new memory and skill proposals.', autoApprove ? 'warning' : 'info');
          return;
        }
        if (action === 'auto') {
          if (id !== 'on' && id !== 'off') throw new Error('Use /learn auto on|off.');
          auto = id === 'on';
          pi.appendEntry('learn-auto', { enabled: auto });
          if (!auto) cancel();
          notify(ctx, `Learn automatic review ${auto ? 'on' : 'off'} for this session.`);
          return;
        }
        if (action === 'review') {
          await ctx.waitForIdle();
          await runReview(ctx);
          return;
        }
        const current = currentStore(ctx);
        if (action === 'pending') {
          const pending = current.list().filter(record => record.state === 'pending' || record.state === 'prepared');
          report(pending.length ? pending.map(record => `${record.id} [${record.state}] ${record.input.scope}/${record.input.kind}/${record.input.name}: ${record.input.reason}`).join('\n') : 'Learn: no pending proposals.');
          return;
        }
        if (!id) throw new Error('Provide a proposal ID.');
        const record = current.get(id);
        if (action === 'diff') { report(preview(record)); return; }
        if (action === 'reject') { current.reject(id); notify(ctx, 'Learn: proposal rejected.'); return; }
        if (action !== 'approve' && action !== 'undo') throw new Error('Use pending, diff, approve, reject, undo, review, auto or approval.');
        if (!ctx.hasUI) throw new Error('Approval and undo require an interactive confirmation.');
        const details = preview(record);
        const recordHash = hash(JSON.stringify(record));
        const captured = generation;
        const controller = new AbortController();
        const assertActive = () => {
          if (generation !== captured || controller.signal.aborted) throw new Error('Session changed; approval cancelled.');
        };
        confirmations.add(controller);
        let confirmed: boolean;
        try {
          confirmed = await ctx.ui.confirm(
            action === 'approve' ? 'Apply this exact learning proposal?' : 'Undo this learning? BEFORE will be restored; a newly created file will be removed.',
            details, { timeout: 120_000, signal: controller.signal },
          );
        } finally { confirmations.delete(controller); }
        assertActive();
        if (!confirmed) return;
        const target = current.target(record.input, true);
        const applied = await withFileMutationQueue(target, async () => {
          assertActive();
          return action === 'approve' ? current.apply(id, recordHash) : current.undo(id, recordHash);
        });
        notify(ctx, `Learn: ${applied.state}. Reloading resources and memory.`);
        await ctx.reload();
        return;
      } catch (error) {
        if (generation === commandGeneration) notify(ctx, `Learn: ${String(error)}`, 'error');
      }
    },
  });
}
