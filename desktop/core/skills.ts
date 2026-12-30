import type { SkillDefinition } from './types'

export const BUILTIN_SKILLS: SkillDefinition[] = [
  {
    id: 'solve-screen-question',
    name: 'Answer Screen Question',
    tagline: 'Read the question on screen, explain the right answer, and highlight it.',
    category: 'vision',
    apps: ['Brave Browser', 'Google Chrome', 'Safari', 'Preview'],
    executionMode: 'screen',
    promptTemplate:
      'Read the question and options on my screen, explain the right answer, and highlight the correct option.',
  },
  {
    id: 'brave-github-research',
    name: 'GitHub Deep Search',
    tagline: 'Open Brave, navigate to GitHub, and search repositories for a topic.',
    category: 'research',
    apps: ['Brave Browser', 'Google Chrome', 'Visual Studio Code'],
    executionMode: 'plan',
    needsInput: true,
    inputPlaceholder: 'Topic or library (e.g. convex)',
    promptTemplate: 'Open Brave, go to GitHub, and search for {{input}}',
  },
  {
    id: 'screen-to-notes',
    name: 'Screen Brief to Notes',
    tagline: 'Capture what is visible on screen and save a clean summary in Notes.',
    category: 'productivity',
    apps: ['Notes', 'TextEdit', 'Brave Browser', 'Visual Studio Code'],
    executionMode: 'plan',
    promptTemplate: 'Open Notes and write a summary of my screen',
  },
  {
    id: 'quick-calculator',
    name: 'Calculator Math',
    tagline: 'Open Calculator and evaluate an arithmetic expression.',
    category: 'desktop',
    apps: ['Calculator', 'Notes'],
    executionMode: 'plan',
    needsInput: true,
    inputPlaceholder: 'Expression (e.g. 25 multiplied by 8)',
    promptTemplate: 'Open Calculator and calculate {{input}}',
  },
  {
    id: 'vision-drive-task',
    name: 'Vision Drive Any App',
    tagline: 'Use live screen vision to click, type, and complete a task in any app.',
    category: 'vision',
    apps: ['Brave Browser', 'Safari', 'Spotify', 'Finder', 'Visual Studio Code'],
    executionMode: 'vision',
    needsInput: true,
    inputPlaceholder: 'Describe what to click or do on screen',
    promptTemplate: '{{input}}',
  },
  {
    id: 'organize-practice-folder',
    name: 'Safe Folder Organizer',
    tagline: 'Safely sort and organize files inside the practice folder.',
    category: 'productivity',
    apps: ['Finder'],
    executionMode: 'plan',
    promptTemplate: 'Organize practice folder',
  },
  {
    id: 'skill-region-snip',
    name: 'Quick Snip Region',
    tagline: 'Select any box on screen for an instant researched answer',
    category: 'vision',
    apps: ['Brave Browser', 'Google Chrome', 'Safari', 'Preview', 'Visual Studio Code', 'Notes'],
    executionMode: 'screen',
    promptTemplate: 'Quick snip screen region and return a concise researched answer.',
  },
]

function cloneSkill(skill: SkillDefinition): SkillDefinition {
  return {
    ...skill,
    apps: [...skill.apps],
  }
}

function appMatchScore(skill: SkillDefinition, normalizedApp: string): number {
  let best = 0
  for (const app of skill.apps) {
    const candidate = app.toLowerCase()
    if (candidate === normalizedApp) {
      return 2
    }
    if (candidate.includes(normalizedApp) || normalizedApp.includes(candidate)) {
      best = Math.max(best, 1)
    }
  }
  return best
}

export function suggestSkillsForApp(appName?: string): SkillDefinition[] {
  const normalized = appName?.trim().toLowerCase() ?? ''
  if (!normalized) {
    return BUILTIN_SKILLS.map(cloneSkill)
  }

  return BUILTIN_SKILLS.map((skill, index) => ({
    skill,
    index,
    score: appMatchScore(skill, normalized),
  }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => cloneSkill(entry.skill))
}

export function buildSkillPrompt(skill: SkillDefinition, input?: string): string {
  const cleanedInput = (input ?? '').trim()
  if (skill.needsInput && !cleanedInput) {
    throw new Error(`Skill "${skill.name}" requires input before running.`)
  }

  return skill.promptTemplate.replace(/\{\{input\}\}/g, () => cleanedInput).trim()
}
