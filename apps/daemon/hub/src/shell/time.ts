// The Hub's one home of painted dates (S14 HS10, R35): the machine's local time, DD.MM.YYYY and the 24-hour clock. The bodies are the contracts' time-text, which the overlay's My Market widget reads too (S15b R27).
import * as time from '@exile-workbench/contracts/time-text';

export const fmtClock = time.fmtClock;
export const fmtClockSec = time.fmtClockSec;
export const fmtDate = time.fmtDate;
export const fmtDateTime = time.fmtDateTime;
export const hasTime = time.hasTime;
export const fmtAgo = time.fmtAgo;
export const fmtIn = time.fmtIn;
export const fmtDuration = time.fmtDuration;
