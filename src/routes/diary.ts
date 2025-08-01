import { Router } from 'express';
import { 
  getDiaryEntries,
  getDiaryEntry,
  createDiaryEntry,
  updateDiaryEntry,
  deleteDiaryEntry,
  getUserDiary,
  getDiaryStats
} from '../controllers/diaryController';
import { isAuth } from '../middleware/auth';

const router = Router();

// Get all diary entries (with filters)
router.get('/', getDiaryEntries);

// Get specific diary entry
router.get('/:entryId', getDiaryEntry);

// Create new diary entry
router.post('/', isAuth, createDiaryEntry);

// Update diary entry
router.put('/:entryId', isAuth, updateDiaryEntry);

// Delete diary entry
router.delete('/:entryId', isAuth, deleteDiaryEntry);

// Get user's diary entries
router.get('/user/:userId', getUserDiary);

// Get user's diary statistics
router.get('/user/:userId/stats', getDiaryStats);

export default router;