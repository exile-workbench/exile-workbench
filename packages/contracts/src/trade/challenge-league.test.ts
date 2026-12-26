// @layer unit. S16 A2, A4: the one league chooser and the variant rule.
import { describe, expect, it } from 'vitest';
import { challengeLeagueOf, isLeagueOrVariant, isSsfLeague } from './challenge-league.ts';

describe('challengeLeagueOf', () => {
  it('answers the first listed league that is neither permanent nor private, in GGG order', () => {
    expect(
      challengeLeagueOf([
        'Forbidden Rites',
        'HC Forbidden Rites',
        'Runes of Aldur',
        'Standard',
        'Hardcore',
      ]),
    ).toBe('Forbidden Rites');
    expect(
      challengeLeagueOf(['Standard', 'Hardcore', 'Ruthless', 'My League (PL123)', 'Mercenaries']),
    ).toBe('Mercenaries');
  });

  it('release day: the base league wins over its HC and SSF variants whatever their order; the 09.12.2026 list (Standard, Hardcore) has none', () => {
    expect(
      challengeLeagueOf([
        'HC Conquerors of Wraeclast',
        'SSF Conquerors of Wraeclast',
        'HC SSF Conquerors of Wraeclast',
        'Conquerors of Wraeclast',
        'Standard',
        'Hardcore',
      ]),
    ).toBe('Conquerors of Wraeclast');
    expect(challengeLeagueOf(['Hardcore Mercenaries', 'Mercenaries', 'Standard'])).toBe(
      'Mercenaries',
    );
    expect(challengeLeagueOf(['Standard', 'Hardcore'])).toBeNull();
  });

  // Review C1: with Standard and Hardcore dropped first, their SSF forms read as challenge leagues.
  it('PoE1 shape: no SSF or Hardcore form of Standard is picked, the challenge league is', () => {
    expect(
      challengeLeagueOf([
        'Standard',
        'Hardcore',
        'Solo Self-Found',
        'Hardcore SSF',
        'Ruthless',
        'Hardcore Ruthless',
        'SSF Ruthless',
        'Allflame',
        'Hardcore Allflame',
        'HC SSF Allflame',
        'SSF Allflame',
      ]),
    ).toBe('Allflame');
    expect(
      challengeLeagueOf(['Standard', 'Hardcore', 'Solo Self-Found', 'Hardcore SSF']),
    ).toBeNull();
  });

  it('PoE2 shape: the SSF and HC forms of Standard and of the new league are never picked', () => {
    expect(
      challengeLeagueOf([
        'Solo Self-Found',
        'Hardcore SSF',
        'SSF Conquerors of Wraeclast',
        'HC SSF Conquerors of Wraeclast',
        'HC Conquerors of Wraeclast',
        'Conquerors of Wraeclast',
        'Standard',
        'Hardcore',
      ]),
    ).toBe('Conquerors of Wraeclast');
  });

  // PoE2 1.0 (11.12.2026): Early Access characters move to a separate permanent league whose name GGG had not published.
  it('an Early Access league in any spelling, or its Hardcore or SSF form, is permanent: never the challenge league', () => {
    const earlyAccess = [
      'Early Access Standard',
      'Standard (Early Access)',
      'Early Access',
      'Early Access Hardcore',
      'Hardcore (Early Access)',
      'HC Early Access Standard',
      'SSF Early Access Standard',
      'Early Access Solo Self-Found',
    ];
    for (const id of earlyAccess) {
      expect(challengeLeagueOf([id, 'Standard', 'Hardcore']), id).toBeNull();
    }
    expect(challengeLeagueOf([...earlyAccess, 'Conquerors of Wraeclast', 'Standard'])).toBe(
      'Conquerors of Wraeclast',
    );
  });

  it('answers null for a list with only permanent or private leagues, or none', () => {
    expect(challengeLeagueOf(['Standard', 'Hardcore', 'Mine (PL1)'])).toBeNull();
    expect(challengeLeagueOf([])).toBeNull();
  });
});

describe('isSsfLeague', () => {
  it('reads every SSF form as SSF, a trade league as not', () => {
    for (const id of [
      'Solo Self-Found',
      'Hardcore SSF',
      'SSF Allflame',
      'HC SSF R Allflame',
      'SSF Ruthless',
    ]) {
      expect(isSsfLeague(id), id).toBe(true);
    }
    for (const id of ['Standard', 'Hardcore', 'Allflame', 'HC Conquerors of Wraeclast']) {
      expect(isSsfLeague(id), id).toBe(false);
    }
  });
});

describe('isLeagueOrVariant', () => {
  it('reads the league and its HC and SSF variants as one, and another league as another', () => {
    expect(isLeagueOrVariant('Conquerors of Wraeclast', 'Conquerors of Wraeclast')).toBe(true);
    expect(isLeagueOrVariant('HC Conquerors of Wraeclast', 'Conquerors of Wraeclast')).toBe(true);
    expect(isLeagueOrVariant('Forbidden Rites', 'Conquerors of Wraeclast')).toBe(false);
    expect(isLeagueOrVariant('Standard', 'Conquerors of Wraeclast')).toBe(false);
  });
});
