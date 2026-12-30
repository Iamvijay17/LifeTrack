// The domain operations of the challenges (see api.js).
import { createChallengeApi } from '@lifetrack/data/challenges'
import * as store from '@/hooks/store'

export const {
  createChallenge,
  updateChallenge,
  deleteChallenge,
  pauseChallenge,
  resumeChallenge,
  cancelChallenge,
  completeChallenge,
  settleChallenges,
  checkInChallenge,
  updateCheckin,
  removeCheckin,
  saveChallengeTemplate,
} = createChallengeApi(store)
