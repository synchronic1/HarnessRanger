/**
 * Unknown Unknowns Framework
 *
 * The meta-pattern that makes all other patterns self-improving. Based on the
 * Thariq Shihipar field guide researched by Fable 5. Implements a five-stage
 * process for surfacing blindspots, generating alternatives, clarifying
 * ambiguities, tracking deviations, and verifying outcomes.
 *
 * Five Stages:
 *   1. Blindspot Pass  — scan for unknown unknowns before complex tasks
 *   2. Brainstorm + Prototype — generate multiple design directions
 *   3. Reverse Interview — model interviews user about ambiguities
 *   4. Implementation Notes — running deviations log
 *   5. Post-Implementation Quiz — quiz user on what changed
 *
 * @module unknown-unknowns
 */

// =============================================================================
// Types (JSDoc)
// =============================================================================

/**
 * @typedef {'blindspot_pass'|'brainstorm_prototype'|'reverse_interview'|'implementation_notes'|'post_implementation_quiz'} StageName
 */

/**
 * @typedef {Object} BlindspotEntry
 * @property {string} id - Unique identifier
 * @property {string} description - What the blindspot is
 * @property {string} category - Category (e.g. 'technical', 'domain', 'process', 'social')
 * @property {number} severity - 1–5 severity rating
 * @property {string} mitigation - How to mitigate this blindspot
 * @property {string} [timestamp] - ISO timestamp when added
 */

/**
 * @typedef {Object} AlternativeEntry
 * @property {string} id - Unique identifier
 * @property {string} title - Short title for this direction
 * @property {string} description - Full description of the alternative
 * @property {string[]} pros - List of advantages
 * @property {string[]} cons - List of disadvantages
 * @property {string} [selected] - Whether this was selected ('yes', 'no', 'pending')
 * @property {string} [timestamp] - ISO timestamp when added
 */

/**
 * @typedef {Object} ClarificationEntry
 * @property {string} id - Unique identifier
 * @property {string} question - The question posed to the user
 * @property {string} context - What prompted this question
 * @property {string} [answer] - The user's response
 * @property {string} [resolvedAt] - ISO timestamp when answered
 */

/**
 * @typedef {Object} DeviationEntry
 * @property {string} id - Unique identifier
 * @property {string} description - What deviated from the plan
 * @property {string} originalPlan - What was originally planned
 * @property {string} reason - Why the deviation occurred
 * @property {string} impact - Impact assessment
 * @property {string} [timestamp] - ISO timestamp when added
 */

/**
 * @typedef {Object} QuizEntry
 * @property {string} id - Unique identifier
 * @property {string} question - The question to ask the user
 * @property {string} expectedAnswer - What the model expects the user to say
 * @property {string} [actualAnswer] - What the user actually said
 * @property {boolean} [matched] - Whether the answer matched expectations
 * @property {string} [askedAt] - ISO timestamp when asked
 * @property {string} [answeredAt] - ISO timestamp when answered
 */

/**
 * @typedef {Object} WorkflowState
 * @property {string} id - Unique workflow identifier
 * @property {string} name - Human-readable workflow name
 * @property {StageName} stage - Current stage
 * @property {BlindspotEntry[]} blindspots - Blindspots identified
 * @property {AlternativeEntry[]} alternatives - Design alternatives generated
 * @property {ClarificationEntry[]} clarifications - Clarifications gathered
 * @property {DeviationEntry[]} deviations - Implementation deviations logged
 * @property {QuizEntry[]} quiz - Post-implementation quiz entries
 * @property {'active'|'completed'|'abandoned'} status - Workflow status
 * @property {string} createdAt - ISO timestamp of creation
 * @property {string} [completedAt] - ISO timestamp of completion
 * @property {string} [context] - Optional context description
 */

// =============================================================================
// Constants
// =============================================================================

/**
 * Ordered list of stage names for progression.
 * @type {StageName[]}
 */
export const STAGE_ORDER = [
  'blindspot_pass',
  'brainstorm_prototype',
  'reverse_interview',
  'implementation_notes',
  'post_implementation_quiz',
];

/**
 * Human-readable labels for each stage.
 * @type {Record<StageName, string>}
 */
export const STAGE_LABELS = {
  blindspot_pass: 'Blindspot Pass',
  brainstorm_prototype: 'Brainstorm + Prototype',
  reverse_interview: 'Reverse Interview',
  implementation_notes: 'Implementation Notes',
  post_implementation_quiz: 'Post-Implementation Quiz',
};

/**
 * Stage prompts used by generateStagePrompt().
 * Each prompt is a structured instruction set for the model at that stage.
 *
 * @type {Record<StageName, string>}
 */
export const STAGE_PROMPTS = {
  blindspot_pass:
    '## Blindspot Pass\n' +
    'Before proceeding with this task, systematically scan for unknown unknowns.\n' +
    '\n' +
    '### Instructions\n' +
    '1. List at least 3 things you assume to be true about this task.\n' +
    '2. For each assumption, ask: "What if this is wrong?"\n' +
    '3. Identify areas where you lack sufficient context or expertise.\n' +
    '4. Consider failure modes that would not be obvious from the task description.\n' +
    '5. Rate each blindspot by severity (1–5) and propose a mitigation.\n' +
    '\n' +
    '### Categories to check\n' +
    '- Technical: dependencies, platform constraints, version compatibility\n' +
    '- Domain: terminology, business rules, regulatory requirements\n' +
    '- Process: stakeholder expectations, review cycles, deployment windows\n' +
    '- Social: team dynamics, communication channels, decision authority\n' +
    '\n' +
    '### Output format\n' +
    'For each blindspot, provide: description, category, severity (1–5), mitigation.',

  brainstorm_prototype:
    '## Brainstorm + Prototype\n' +
    'Generate multiple design directions before committing to one.\n' +
    '\n' +
    '### Instructions\n' +
    '1. Propose at least 2–3 distinct approaches to this task.\n' +
    '2. For each approach, list concrete pros and cons.\n' +
    '3. Identify which approach you recommend and why.\n' +
    '4. If applicable, sketch a minimal prototype or pseudocode for each approach.\n' +
    '5. Flag any approach that would require significant rework if assumptions change.\n' +
    '\n' +
    '### Evaluation criteria\n' +
    '- Feasibility: can this be done with available tools and time?\n' +
    '- Maintainability: how easy is this to change later?\n' +
    '- Risk: what could go wrong with this approach?\n' +
    '- Novelty: does this introduce new patterns or reuse proven ones?\n' +
    '\n' +
    '### Output format\n' +
    'For each alternative: title, description, pros list, cons list, recommendation.',

  reverse_interview:
    '## Reverse Interview\n' +
    'Interview the user to surface ambiguities before proceeding.\n' +
    '\n' +
    '### Instructions\n' +
    '1. Identify at least 3–5 ambiguities in the task as stated.\n' +
    '2. For each ambiguity, formulate a clear, specific question.\n' +
    '3. Explain why each question matters — what decision depends on the answer.\n' +
    '4. Prioritize questions that would change your approach if answered differently.\n' +
    '5. Avoid yes/no questions where possible; ask for specifics.\n' +
    '\n' +
    '### Question types to consider\n' +
    '- Scope: "Should this handle edge case X?"\n' +
    '- Priority: "Which of these outcomes matters most?"\n' +
    '- Constraint: "Are there hard limits on resource Y?"\n' +
    '- Preference: "Do you prefer pattern A or pattern B?"\n' +
    '- Timeline: "Is this needed by a specific date?"\n' +
    '\n' +
    '### Output format\n' +
    'For each question: the question, the context/ambiguity it addresses, why it matters.',

  implementation_notes:
    '## Implementation Notes\n' +
    'Log deviations from the plan as they occur during implementation.\n' +
    '\n' +
    '### Instructions\n' +
    '1. Whenever you deviate from the agreed plan, log it immediately.\n' +
    '2. Describe what changed, what was originally planned, and why.\n' +
    '3. Assess the impact of the deviation on timeline, quality, or scope.\n' +
    '4. If the deviation introduces new blindspots, flag them.\n' +
    '5. Keep entries concise — this is a running log, not a retrospective.\n' +
    '\n' +
    '### When to log\n' +
    '- A chosen alternative turns out to be infeasible\n' +
    '- A clarification reveals new information that changes the approach\n' +
    '- An unexpected technical constraint surfaces\n' +
    '- Scope creeps beyond the original plan\n' +
    '- A dependency fails or behaves unexpectedly\n' +
    '\n' +
    '### Output format\n' +
    'For each deviation: description, original plan, reason, impact assessment.',

  post_implementation_quiz:
    '## Post-Implementation Quiz\n' +
    'Verify that the user is aware of what actually changed during implementation.\n' +
    '\n' +
    '### Instructions\n' +
    '1. Review the implementation notes log for significant deviations.\n' +
    '2. Formulate 3–5 questions that test whether the user knows what changed.\n' +
    '3. Focus on deviations that affect the user\'s mental model of the result.\n' +
    '4. Include at least one question about a blindspot that was discovered.\n' +
    '5. For each question, state what you expect the user to answer.\n' +
    '\n' +
    '### Question types\n' +
    '- Deviation awareness: "Did you know that X was implemented differently than planned?"\n' +
    '- Outcome verification: "Were you expecting Y to work differently?"\n' +
    '- Blindspot confirmation: "Were you aware that Z was a risk factor?"\n' +
    '- Satisfaction check: "Does the result meet your expectations for W?"\n' +
    '\n' +
    '### Output format\n' +
    'For each question: the question, the expected answer, what deviation/blindspot it references.',
};

// =============================================================================
// ID Generator
// =============================================================================

let _idCounter = 0;

/**
 * Generate a short unique identifier.
 * @param {string} prefix - Prefix for the ID
 * @returns {string} Unique ID string
 */
function generateId(prefix) {
  _idCounter += 1;
  const ts = Date.now().toString(36);
  const seq = _idCounter.toString(36).padStart(4, '0');
  return `${prefix}_${ts}_${seq}`;
}

// =============================================================================
// UnknownUnknownsFramework
// =============================================================================

/**
 * The Unknown Unknowns Framework — a five-stage meta-pattern for surfacing
 * blindspots, generating alternatives, clarifying ambiguities, tracking
 * deviations, and verifying outcomes.
 *
 * Each workflow progresses through five stages in order. At each stage, the
 * framework provides a structured prompt and methods to capture the model's
 * output. A final report can be generated at any time.
 */
export class UnknownUnknownsFramework {
  /**
   * @param {Object} [options]
   * @param {WorkflowState[]} [options.workflows] - Pre-existing workflows to load
   */
  constructor(options = {}) {
    /** @type {Map<string, WorkflowState>} */
    this.workflows = new Map();

    if (options.workflows) {
      for (const wf of options.workflows) {
        this.workflows.set(wf.id, wf);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Workflow Lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Start a new workflow at the Blindspot Pass stage.
   *
   * @param {string} id - Unique workflow identifier
   * @param {string} name - Human-readable name for this workflow
   * @param {Object} [options]
   * @param {string} [options.context] - Optional context description
   * @returns {WorkflowState} The newly created workflow
   * @throws {Error} If a workflow with this id already exists
   */
  startWorkflow(id, name, options = {}) {
    if (this.workflows.has(id)) {
      throw new Error(`Workflow "${id}" already exists.`);
    }

    /** @type {WorkflowState} */
    const workflow = {
      id,
      name,
      stage: 'blindspot_pass',
      blindspots: [],
      alternatives: [],
      clarifications: [],
      deviations: [],
      quiz: [],
      status: 'active',
      createdAt: new Date().toISOString(),
      context: options.context || undefined,
    };

    this.workflows.set(id, workflow);
    return workflow;
  }

  /**
   * Advance a workflow to the next stage.
   *
   * @param {string} workflowId - The workflow to advance
   * @returns {WorkflowState} The updated workflow
   * @throws {Error} If the workflow is not found or already at the final stage
   */
  advanceStage(workflowId) {
    const wf = this._getWorkflow(workflowId);
    const currentIndex = STAGE_ORDER.indexOf(wf.stage);

    if (currentIndex === -1) {
      throw new Error(`Unknown stage "${wf.stage}" in workflow "${workflowId}".`);
    }

    if (currentIndex >= STAGE_ORDER.length - 1) {
      throw new Error(
        `Workflow "${workflowId}" is already at the final stage "${wf.stage}". ` +
        'Use completeWorkflow() to finish it.'
      );
    }

    wf.stage = STAGE_ORDER[currentIndex + 1];
    return wf;
  }

  /**
   * Mark a workflow as completed.
   *
   * @param {string} workflowId - The workflow to complete
   * @param {'completed'|'abandoned'} [status='completed'] - Final status
   * @returns {WorkflowState} The updated workflow
   * @throws {Error} If the workflow is not found
   */
  completeWorkflow(workflowId, status = 'completed') {
    const wf = this._getWorkflow(workflowId);
    wf.status = status;
    wf.completedAt = new Date().toISOString();
    return wf;
  }

  // ---------------------------------------------------------------------------
  // Data Entry Methods
  // ---------------------------------------------------------------------------

  /**
   * Add a blindspot entry to a workflow.
   *
   * @param {string} workflowId - Target workflow
   * @param {Object} entry - Blindspot data
   * @param {string} entry.description - What the blindspot is
   * @param {string} entry.category - Category ('technical', 'domain', 'process', 'social')
   * @param {number} entry.severity - Severity rating 1–5
   * @param {string} entry.mitigation - How to mitigate
   * @returns {BlindspotEntry} The created entry
   * @throws {Error} If the workflow is not found
   */
  addBlindspot(workflowId, entry) {
    const wf = this._getWorkflow(workflowId);

    /** @type {BlindspotEntry} */
    const blindspot = {
      id: generateId('bs'),
      description: entry.description,
      category: entry.category,
      severity: entry.severity,
      mitigation: entry.mitigation,
      timestamp: new Date().toISOString(),
    };

    wf.blindspots.push(blindspot);
    return blindspot;
  }

  /**
   * Add a design alternative to a workflow.
   *
   * @param {string} workflowId - Target workflow
   * @param {Object} entry - Alternative data
   * @param {string} entry.title - Short title for this direction
   * @param {string} entry.description - Full description
   * @param {string[]} entry.pros - List of advantages
   * @param {string[]} entry.cons - List of disadvantages
   * @param {'yes'|'no'|'pending'} [entry.selected='pending'] - Selection status
   * @returns {AlternativeEntry} The created entry
   * @throws {Error} If the workflow is not found
   */
  addAlternative(workflowId, entry) {
    const wf = this._getWorkflow(workflowId);

    /** @type {AlternativeEntry} */
    const alternative = {
      id: generateId('alt'),
      title: entry.title,
      description: entry.description,
      pros: [...entry.pros],
      cons: [...entry.cons],
      selected: entry.selected || 'pending',
      timestamp: new Date().toISOString(),
    };

    wf.alternatives.push(alternative);
    return alternative;
  }

  /**
   * Add a clarification (question + optional answer) to a workflow.
   *
   * @param {string} workflowId - Target workflow
   * @param {Object} entry - Clarification data
   * @param {string} entry.question - The question posed to the user
   * @param {string} entry.context - What prompted this question
   * @param {string} [entry.answer] - The user's response (optional)
   * @returns {ClarificationEntry} The created entry
   * @throws {Error} If the workflow is not found
   */
  addClarification(workflowId, entry) {
    const wf = this._getWorkflow(workflowId);

    /** @type {ClarificationEntry} */
    const clarification = {
      id: generateId('cl'),
      question: entry.question,
      context: entry.context,
      answer: entry.answer || undefined,
      resolvedAt: entry.answer ? new Date().toISOString() : undefined,
    };

    wf.clarifications.push(clarification);
    return clarification;
  }

  /**
   * Resolve a pending clarification with the user's answer.
   *
   * @param {string} workflowId - Target workflow
   * @param {string} clarificationId - ID of the clarification to resolve
   * @param {string} answer - The user's response
   * @returns {ClarificationEntry} The updated entry
   * @throws {Error} If the workflow or clarification is not found
   */
  resolveClarification(workflowId, clarificationId, answer) {
    const wf = this._getWorkflow(workflowId);
    const entry = wf.clarifications.find((c) => c.id === clarificationId);

    if (!entry) {
      throw new Error(
        `Clarification "${clarificationId}" not found in workflow "${workflowId}".`
      );
    }

    entry.answer = answer;
    entry.resolvedAt = new Date().toISOString();
    return entry;
  }

  /**
   * Add a deviation entry to a workflow.
   *
   * @param {string} workflowId - Target workflow
   * @param {Object} entry - Deviation data
   * @param {string} entry.description - What deviated from the plan
   * @param {string} entry.originalPlan - What was originally planned
   * @param {string} entry.reason - Why the deviation occurred
   * @param {string} entry.impact - Impact assessment
   * @returns {DeviationEntry} The created entry
   * @throws {Error} If the workflow is not found
   */
  addDeviation(workflowId, entry) {
    const wf = this._getWorkflow(workflowId);

    /** @type {DeviationEntry} */
    const deviation = {
      id: generateId('dv'),
      description: entry.description,
      originalPlan: entry.originalPlan,
      reason: entry.reason,
      impact: entry.impact,
      timestamp: new Date().toISOString(),
    };

    wf.deviations.push(deviation);
    return deviation;
  }

  /**
   * Add a quiz question to a workflow.
   *
   * @param {string} workflowId - Target workflow
   * @param {Object} entry - Quiz entry data
   * @param {string} entry.question - The question to ask the user
   * @param {string} entry.expectedAnswer - What the model expects
   * @param {string} [entry.actualAnswer] - What the user actually said (optional)
   * @returns {QuizEntry} The created entry
   * @throws {Error} If the workflow is not found
   */
  addQuizQuestion(workflowId, entry) {
    const wf = this._getWorkflow(workflowId);

    /** @type {QuizEntry} */
    const quizEntry = {
      id: generateId('qz'),
      question: entry.question,
      expectedAnswer: entry.expectedAnswer,
      actualAnswer: entry.actualAnswer || undefined,
      matched: entry.actualAnswer
        ? this._checkAnswerMatch(entry.expectedAnswer, entry.actualAnswer)
        : undefined,
      askedAt: new Date().toISOString(),
      answeredAt: entry.actualAnswer ? new Date().toISOString() : undefined,
    };

    wf.quiz.push(quizEntry);
    return quizEntry;
  }

  /**
   * Record the user's answer to a quiz question.
   *
   * @param {string} workflowId - Target workflow
   * @param {string} quizId - ID of the quiz entry
   * @param {string} actualAnswer - The user's response
   * @returns {QuizEntry} The updated entry
   * @throws {Error} If the workflow or quiz entry is not found
   */
  answerQuizQuestion(workflowId, quizId, actualAnswer) {
    const wf = this._getWorkflow(workflowId);
    const entry = wf.quiz.find((q) => q.id === quizId);

    if (!entry) {
      throw new Error(
        `Quiz entry "${quizId}" not found in workflow "${workflowId}".`
      );
    }

    entry.actualAnswer = actualAnswer;
    entry.matched = this._checkAnswerMatch(entry.expectedAnswer, actualAnswer);
    entry.answeredAt = new Date().toISOString();
    return entry;
  }

  // ---------------------------------------------------------------------------
  // Prompt Generation
  // ---------------------------------------------------------------------------

  /**
   * Generate the stage prompt for a given workflow and stage.
   *
   * Returns the base prompt from STAGE_PROMPTS enriched with the workflow's
   * accumulated context (blindspots, alternatives, clarifications, deviations,
   * quiz entries) so the model has full context for the current stage.
   *
   * @param {string} workflowId - The workflow to generate a prompt for
   * @param {StageName} [stage] - The stage to generate a prompt for.
   *   Defaults to the workflow's current stage.
   * @returns {string} The enriched stage prompt
   * @throws {Error} If the workflow is not found or the stage is unknown
   */
  generateStagePrompt(workflowId, stage) {
    const wf = this._getWorkflow(workflowId);
    const targetStage = stage || wf.stage;

    if (!STAGE_PROMPTS[targetStage]) {
      throw new Error(`Unknown stage "${targetStage}".`);
    }

    const parts = [
      `# Unknown Unknowns Framework: ${STAGE_LABELS[targetStage]}`,
      '',
      `Workflow: ${wf.name} (${wf.id})`,
      `Current stage: ${STAGE_LABELS[targetStage]}`,
      `Status: ${wf.status}`,
      '',
    ];

    // Include accumulated context from prior stages
    if (wf.blindspots.length > 0) {
      parts.push('## Blindspots Identified');
      for (const bs of wf.blindspots) {
        parts.push(
          `- [${bs.severity}/5] ${bs.description} (${bs.category}) — ${bs.mitigation}`
        );
      }
      parts.push('');
    }

    if (wf.alternatives.length > 0) {
      parts.push('## Alternatives Considered');
      for (const alt of wf.alternatives) {
        const sel = alt.selected === 'yes' ? ' [SELECTED]' : '';
        parts.push(`- ${alt.title}${sel}: ${alt.description}`);
      }
      parts.push('');
    }

    if (wf.clarifications.length > 0) {
      const resolved = wf.clarifications.filter((c) => c.answer);
      const pending = wf.clarifications.filter((c) => !c.answer);
      parts.push('## Clarifications');
      if (resolved.length > 0) {
        parts.push('### Resolved');
        for (const cl of resolved) {
          parts.push(`- Q: ${cl.question} → A: ${cl.answer}`);
        }
      }
      if (pending.length > 0) {
        parts.push('### Pending');
        for (const cl of pending) {
          parts.push(`- Q: ${cl.question} (context: ${cl.context})`);
        }
      }
      parts.push('');
    }

    if (wf.deviations.length > 0) {
      parts.push('## Deviations Logged');
      for (const dv of wf.deviations) {
        parts.push(
          `- ${dv.description} (was: ${dv.originalPlan}) — ${dv.reason} — ${dv.impact}`
        );
      }
      parts.push('');
    }

    if (wf.quiz.length > 0) {
      const answered = wf.quiz.filter((q) => q.actualAnswer);
      const unanswered = wf.quiz.filter((q) => !q.actualAnswer);
      parts.push('## Quiz Progress');
      parts.push(`Answered: ${answered.length} / ${wf.quiz.length}`);
      if (unanswered.length > 0) {
        parts.push('### Unanswered');
        for (const qz of unanswered) {
          parts.push(`- ${qz.question} (expected: ${qz.expectedAnswer})`);
        }
      }
      parts.push('');
    }

    // Append the stage-specific prompt
    parts.push('---');
    parts.push('');
    parts.push(STAGE_PROMPTS[targetStage]);

    return parts.join('\n');
  }

  // ---------------------------------------------------------------------------
  // Report Generation
  // ---------------------------------------------------------------------------

  /**
   * Generate a comprehensive markdown report for a workflow.
   *
   * @param {string} workflowId - The workflow to report on
   * @returns {string} Markdown report
   * @throws {Error} If the workflow is not found
   */
  generateReport(workflowId) {
    const wf = this._getWorkflow(workflowId);

    const lines = [
      `# Unknown Unknowns Report: ${wf.name}`,
      '',
      `**Workflow ID:** ${wf.id}`,
      `**Status:** ${wf.status}`,
      `**Created:** ${wf.createdAt}`,
      wf.completedAt ? `**Completed:** ${wf.completedAt}` : '',
      wf.context ? `**Context:** ${wf.context}` : '',
      '',
      '---',
      '',
    ];

    // Stage progression
    lines.push('## Stage Progression');
    lines.push('');
    lines.push('| # | Stage | Status |');
    lines.push('|---|-------|--------|');
    for (let i = 0; i < STAGE_ORDER.length; i++) {
      const stageName = STAGE_ORDER[i];
      const label = STAGE_LABELS[stageName];
      const currentIndex = STAGE_ORDER.indexOf(wf.stage);
      const status =
        i < currentIndex
          ? 'Complete'
          : i === currentIndex
            ? 'Current'
            : 'Pending';
      lines.push(`| ${i + 1} | ${label} | ${status} |`);
    }
    lines.push('');

    // Blindspots
    lines.push('## Blindspots Identified');
    lines.push('');
    if (wf.blindspots.length === 0) {
      lines.push('_No blindspots recorded._');
    } else {
      lines.push('| # | Description | Category | Severity | Mitigation |');
      lines.push('|---|-------------|----------|----------|------------|');
      for (let i = 0; i < wf.blindspots.length; i++) {
        const bs = wf.blindspots[i];
        lines.push(
          `| ${i + 1} | ${bs.description} | ${bs.category} | ${bs.severity}/5 | ${bs.mitigation} |`
        );
      }
    }
    lines.push('');

    // Alternatives
    lines.push('## Alternatives Considered');
    lines.push('');
    if (wf.alternatives.length === 0) {
      lines.push('_No alternatives recorded._');
    } else {
      for (const alt of wf.alternatives) {
        const sel = alt.selected === 'yes' ? ' (Selected)' : '';
        lines.push(`### ${alt.title}${sel}`);
        lines.push('');
        lines.push(alt.description);
        lines.push('');
        lines.push('**Pros:**');
        for (const pro of alt.pros) {
          lines.push(`- ${pro}`);
        }
        lines.push('');
        lines.push('**Cons:**');
        for (const con of alt.cons) {
          lines.push(`- ${con}`);
        }
        lines.push('');
      }
    }

    // Clarifications
    lines.push('## Clarifications');
    lines.push('');
    if (wf.clarifications.length === 0) {
      lines.push('_No clarifications recorded._');
    } else {
      lines.push('| # | Question | Context | Answer |');
      lines.push('|---|----------|---------|--------|');
      for (let i = 0; i < wf.clarifications.length; i++) {
        const cl = wf.clarifications[i];
        const answer = cl.answer || '_Pending_';
        lines.push(`| ${i + 1} | ${cl.question} | ${cl.context} | ${answer} |`);
      }
    }
    lines.push('');

    // Deviations
    lines.push('## Implementation Deviations');
    lines.push('');
    if (wf.deviations.length === 0) {
      lines.push('_No deviations recorded._');
    } else {
      lines.push('| # | Description | Original Plan | Reason | Impact |');
      lines.push('|---|-------------|---------------|--------|--------|');
      for (let i = 0; i < wf.deviations.length; i++) {
        const dv = wf.deviations[i];
        lines.push(
          `| ${i + 1} | ${dv.description} | ${dv.originalPlan} | ${dv.reason} | ${dv.impact} |`
        );
      }
    }
    lines.push('');

    // Quiz
    lines.push('## Post-Implementation Quiz');
    lines.push('');
    if (wf.quiz.length === 0) {
      lines.push('_No quiz entries recorded._');
    } else {
      lines.push('| # | Question | Expected | Actual | Match |');
      lines.push('|---|----------|----------|--------|-------|');
      for (let i = 0; i < wf.quiz.length; i++) {
        const qz = wf.quiz[i];
        const actual = qz.actualAnswer || '_Not answered_';
        const match =
          qz.matched === undefined
            ? '_Pending_'
            : qz.matched
              ? 'Yes'
              : 'No';
        lines.push(
          `| ${i + 1} | ${qz.question} | ${qz.expectedAnswer} | ${actual} | ${match} |`
        );
      }
    }
    lines.push('');

    // Summary
    lines.push('## Summary');
    lines.push('');
    const totalBlindspots = wf.blindspots.length;
    const highSeverity = wf.blindspots.filter((b) => b.severity >= 4).length;
    const totalAlternatives = wf.alternatives.length;
    const selectedAlt = wf.alternatives.filter((a) => a.selected === 'yes').length;
    const totalClarifications = wf.clarifications.length;
    const resolvedClarifications = wf.clarifications.filter((c) => c.answer).length;
    const totalDeviations = wf.deviations.length;
    const totalQuiz = wf.quiz.length;
    const matchedQuiz = wf.quiz.filter((q) => q.matched === true).length;

    lines.push(`- **Blindspots:** ${totalBlindspots} identified (${highSeverity} high-severity)`);
    lines.push(`- **Alternatives:** ${totalAlternatives} considered (${selectedAlt} selected)`);
    lines.push(`- **Clarifications:** ${resolvedClarifications}/${totalClarifications} resolved`);
    lines.push(`- **Deviations:** ${totalDeviations} logged`);
    lines.push(`- **Quiz:** ${matchedQuiz}/${totalQuiz} answers matched expectations`);

    return lines.join('\n');
  }

  // ---------------------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------------------

  /**
   * Export all workflows as a JSON-serializable object.
   *
   * @returns {Object} Serializable representation
   */
  exportWorkflows() {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      workflows: Array.from(this.workflows.values()),
    };
  }

  /**
   * Import workflows from a previously exported JSON object.
   *
   * Merges into existing workflows. Existing workflows with the same ID are
   * overwritten.
   *
   * @param {Object} data - The data from exportWorkflows()
   * @returns {number} Number of workflows imported
   * @throws {Error} If the data format is invalid
   */
  importWorkflows(data) {
    if (!data || !Array.isArray(data.workflows)) {
      throw new Error(
        'Invalid import data: expected an object with a "workflows" array.'
      );
    }

    let count = 0;
    for (const wf of data.workflows) {
      if (!wf.id || !wf.name || !wf.stage) {
        throw new Error(
          'Invalid workflow entry: each entry must have id, name, and stage.'
        );
      }
      this.workflows.set(wf.id, wf);
      count++;
    }

    return count;
  }

  /**
   * Get a workflow by ID.
   *
   * @param {string} workflowId - The workflow ID
   * @returns {WorkflowState|undefined} The workflow, or undefined if not found
   */
  getWorkflow(workflowId) {
    return this.workflows.get(workflowId);
  }

  /**
   * Delete a workflow by ID.
   *
   * @param {string} workflowId - The workflow ID to delete
   * @returns {boolean} Whether the workflow was found and deleted
   */
  deleteWorkflow(workflowId) {
    return this.workflows.delete(workflowId);
  }

  /**
   * List all workflow IDs and names.
   *
   * @returns {Array<{id: string, name: string, stage: StageName, status: string}>}
   */
  listWorkflows() {
    return Array.from(this.workflows.values()).map((wf) => ({
      id: wf.id,
      name: wf.name,
      stage: wf.stage,
      status: wf.status,
    }));
  }

  // ---------------------------------------------------------------------------
  // Internal Helpers
  // ---------------------------------------------------------------------------

  /**
   * Get a workflow by ID or throw.
   * @param {string} workflowId
   * @returns {WorkflowState}
   * @private
   */
  _getWorkflow(workflowId) {
    const wf = this.workflows.get(workflowId);
    if (!wf) {
      throw new Error(`Workflow "${workflowId}" not found.`);
    }
    return wf;
  }

  /**
   * Simple heuristic to check if an actual answer matches the expected answer.
   * Uses case-insensitive substring matching. Override this in subclasses for
   * more sophisticated matching (e.g., semantic similarity).
   *
   * @param {string} expected - The expected answer
   * @param {string} actual - The actual answer
   * @returns {boolean} Whether they match
   * @private
   */
  _checkAnswerMatch(expected, actual) {
    if (!expected || !actual) return false;
    const e = expected.toLowerCase().trim();
    const a = actual.toLowerCase().trim();
    // Check if one contains the other, or if they share significant overlap
    return a.includes(e) || e.includes(a);
  }
}
