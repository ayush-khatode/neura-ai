import { describe, expect, it } from 'vitest'
import { BUILTIN_SKILLS, buildSkillPrompt, suggestSkillsForApp } from './skills'

describe('skills registry', () => {
  it('defines all 7 built-in declarative skills with unique ids and valid metadata', () => {
    expect(BUILTIN_SKILLS).toHaveLength(7)
    const ids = BUILTIN_SKILLS.map((s) => s.id)
    expect(new Set(ids).size).toBe(7)
    expect(ids).toEqual([
      'solve-screen-question',
      'brave-github-research',
      'screen-to-notes',
      'quick-calculator',
      'vision-drive-task',
      'organize-practice-folder',
      'skill-region-snip',
    ])

    for (const skill of BUILTIN_SKILLS) {
      expect(skill.name.trim().length).toBeGreaterThan(0)
      expect(skill.tagline.trim().length).toBeGreaterThan(0)
      expect(skill.apps.length).toBeGreaterThan(0)
      expect(skill.promptTemplate.trim().length).toBeGreaterThan(0)
    }
  })

  it('ranks matching skills first for a given app while keeping all skills available', () => {
    const finderSkills = suggestSkillsForApp('Finder')
    expect(finderSkills).toHaveLength(BUILTIN_SKILLS.length)
    expect(finderSkills.slice(0, 2).map((s) => s.id)).toEqual([
      'vision-drive-task',
      'organize-practice-folder',
    ])

    const calcSkills = suggestSkillsForApp('Calculator')
    expect(calcSkills).toHaveLength(BUILTIN_SKILLS.length)
    expect(calcSkills[0].id).toBe('quick-calculator')
  })

  it('supports case-insensitive and partial app name matching without mutating BUILTIN_SKILLS', () => {
    const beforeIds = BUILTIN_SKILLS.map((s) => s.id)
    const chromeSkills = suggestSkillsForApp('chrome')

    expect(chromeSkills).toHaveLength(BUILTIN_SKILLS.length)
    expect(chromeSkills.slice(0, 2).map((s) => s.id)).toEqual([
      'solve-screen-question',
      'brave-github-research',
    ])

    chromeSkills[0].apps.push('Mutated App')
    expect(BUILTIN_SKILLS.map((s) => s.id)).toEqual(beforeIds)
    expect(BUILTIN_SKILLS[0].apps).not.toContain('Mutated App')
  })

  it('substitutes {{input}} safely including special replacement characters', () => {
    const githubSkill = BUILTIN_SKILLS.find((s) => s.id === 'brave-github-research')!
    const prompt = buildSkillPrompt(githubSkill, '  convex $& $$ realtime  ')
    expect(prompt).toBe('Open Brave, go to GitHub, and search for convex $& $$ realtime')

    const screenSkill = BUILTIN_SKILLS.find((s) => s.id === 'solve-screen-question')!
    expect(buildSkillPrompt(screenSkill)).toBe(
      'Read the question and options on my screen, explain the right answer, and highlight the correct option.',
    )
  })

  it('throws a clear error when a skill requiring input is given blank input', () => {
    const calcSkill = BUILTIN_SKILLS.find((s) => s.id === 'quick-calculator')!
    expect(() => buildSkillPrompt(calcSkill, '')).toThrow(/requires input/i)
    expect(() => buildSkillPrompt(calcSkill, '   ')).toThrow(/Calculator Math/)
    expect(() => buildSkillPrompt(calcSkill)).toThrow(/requires input/i)
  })
})
