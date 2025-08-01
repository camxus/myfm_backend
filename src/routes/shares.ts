import { Router } from 'express';
import { 
  shareProject,
  getReceivedShares,
  getSentShares,
  markShareAsRead,
  deleteShare,
  getShareStats
} from '../controllers/shareController';

const router = Router();

// Share a project
router.post('/', shareProject);

// Get received shares
router.get('/received', getReceivedShares);

// Get sent shares
router.get('/sent', getSentShares);

// Mark share as read
router.put('/:shareId/read', markShareAsRead);

// Delete share
router.delete('/:shareId', deleteShare);

// Get share statistics
router.get('/stats', getShareStats);

export default router;