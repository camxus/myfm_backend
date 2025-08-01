import { Router } from 'express';
import { 
  followUser, 
  unfollowUser, 
  getFollowers, 
  getFollowing, 
  getFollowStatus,
  getRecentDiaryEntries,
  getMutualFollows
} from '../controllers/followController';
import { isAuth } from '../middleware/auth';

const router = Router();

// Get recent diary entries from followed users
router.get('/recent', getRecentDiaryEntries);

// Get mutual follows between current user and target user
router.get('/:userId/mutual', isAuth, getMutualFollows);

router.post('/:userId', isAuth, followUser);
router.delete('/:userId', isAuth, unfollowUser);
router.get('/:userId/followers', getFollowers);
router.get('/:userId/following', getFollowing);
router.get('/:userId/status', isAuth, getFollowStatus);

export default router;