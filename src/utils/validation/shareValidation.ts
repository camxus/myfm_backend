import Joi from 'joi';

export const createShareSchema = Joi.object({
  project_id: Joi.string().required(),
  to_user_id: Joi.string().required(),
  message: Joi.string().max(500).optional(),
});