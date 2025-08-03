#!/bin/bash

set -e

AWS_REGION="eu-west-1"
IAM_USER_NAME="github-deploy-user"

# Create IAM user
echo "Creating IAM user: $IAM_USER_NAME"
aws iam create-user --user-name "$IAM_USER_NAME"

# Attach policy (adjust as needed)
echo "Attaching policy to IAM user"
aws iam attach-user-policy --user-name "$IAM_USER_NAME" \
  --policy-arn arn:aws:iam::aws:policy/AmazonDynamoDBFullAccess

# Create access keys
echo "Creating access keys for $IAM_USER_NAME"
aws iam create-access-key --user-name "$IAM_USER_NAME" > github-deploy-user-credentials.json
echo "Access keys saved to github-deploy-user-credentials.json"

TABLES=("Artists" "Users" "Comments" "Reviews" "DiaryEntries" "Follows" "Projects" "Likes" "Ratings" "Shares" "Notifications" "TrendingProjects")

for TABLE in "${TABLES[@]}"; do
  echo "Creating DynamoDB table: $TABLE"

  case "$TABLE" in
    "Artists")
      PK="artist_id"
      SK=""
      ;;
    "Users")
      PK="user_id"
      SK=""
      ;;
    "Comments")
      PK="review_id"
      SK="comment_id"
      ;;
    "Reviews")
      PK="project_id"
      SK="review_id"
      ;;
    "DiaryEntries")
      PK="user_id"
      SK="entry_date"
      ;;
    "Follows")
      PK="follower_id"
      SK="following_id"
      ;;
    "Projects")
      PK="project_id"
      SK=""
      ;;
    "Likes")
      PK="target_id"
      SK="user_id"
      ;;
    "Ratings")
      PK="project_id"
      SK="user_id"
      ;;
    "Shares")
      PK="to_user_id"
      SK="created_at"
      ;;
    "Notifications")
      PK="user_id"
      SK="notification_id"
      ;;
    "TrendingProjects")
      PK="project_id"
      SK=""
      ;;
    *)
      PK=""
      SK=""
      ;;
  esac

if [ -n "$SK" ]; then
  # Create table with both PK and SK
  aws dynamodb create-table --table-name $TABLE \
    --attribute-definitions AttributeName=$PK,AttributeType=S AttributeName=$SK,AttributeType=S \
    --key-schema AttributeName=$PK,KeyType=HASH AttributeName=$SK,KeyType=RANGE \
    --provisioned-throughput ReadCapacityUnits=5,WriteCapacityUnits=5 \
    --region "$AWS_REGION"
else
  # Create table with only PK
  aws dynamodb create-table --table-name $TABLE \
    --attribute-definitions AttributeName=$PK,AttributeType=S \
    --key-schema AttributeName=$PK,KeyType=HASH \
    --provisioned-throughput ReadCapacityUnits=5,WriteCapacityUnits=5 \
    --region "$AWS_REGION"
fi
done

# Elastic Beanstalk setup
APP_NAME="frontend"
ENV_NAME="frontend"
DOMAIN_NAME="myfm-dev"

echo "Initializing Elastic Beanstalk application"
eb init "$APP_NAME" --platform node.js --region "$AWS_REGION"

echo "Creating Elastic Beanstalk environment"
eb create "$ENV_NAME" --single --cname "$DOMAIN_NAME" --envvars REGION="$AWS_REGION"

echo "Setup complete."

aws cognito-idp create-user-pool \
  --pool-name devUserPool \
  --policies '{
    "PasswordPolicy": {
      "MinimumLength": 8,
      "RequireUppercase": true,
      "RequireLowercase": true,
      "RequireNumbers": true,
      "RequireSymbols": false
    }
  }' \
  --alias-attributes email \
  --auto-verified-attributes email \
  --username-attributes email \
  --mfa-configuration OFF \
  --schema '[
    {"Name": "email", "Required": true, "Mutable": true},
    {"Name": "family_name", "Required": true, "Mutable": true},
    {"Name": "given_name", "Required": true, "Mutable": true}
    {"Name": "custom:user_type", "Required": true, "Mutable": true}
  ]' \
  --region eu-west-1
