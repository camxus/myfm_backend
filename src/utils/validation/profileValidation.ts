import Joi from 'joi';

export const updateUserSchema = Joi.object({
  username: Joi.string().alphanum().min(3).max(30).optional(),
  first_name: Joi.string().min(1).max(50).optional(),
  last_name: Joi.string().min(1).max(50).optional(),
  bio: Joi.string().max(500).allow('').optional(),
  avatar_url: Joi.alternatives().try(
    Joi.string().uri(),
    Joi.string().pattern(/^data:image\/(jpeg|jpg|png|gif);base64,/),
    Joi.object({
      bucket: Joi.string().required(),
      key: Joi.string().required()
    })
  ).optional(),
});