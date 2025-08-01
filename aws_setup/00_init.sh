#!/bin/bash

set -e
brew install jq

PROJECT_SLUG=""
ORG_EMAIL_BASE="camillus.konkwo+$PROJECT_SLUG"
ADMIN_NAME="camillus.konkwo"
PERMISSION_SET_NAME="AdministratorAccess"

# Create dev and prod accounts in AWS Organization
create_account() {
  STAGE=$1
  EMAIL="${ORG_EMAIL_BASE}.${STAGE}@gmail.com"
  ACCOUNT_NAME="$STAGE"

  echo "Creating AWS account: $ACCOUNT_NAME ($EMAIL)"
  CREATE_RESPONSE=$(aws organizations create-account \
    --email "$EMAIL" \
    --account-name "$ACCOUNT_NAME" \
    --role-name OrganizationAccountAccessRole \
    --output json)

  REQUEST_ID=$(echo "$CREATE_RESPONSE" | jq -r '.CreateAccountStatus.Id')

  echo "Waiting for $ACCOUNT_NAME to be fully created..."
  while true; do
    STATUS=$(aws organizations describe-create-account-status \
      --create-account-request-id "$REQUEST_ID" \
      --query 'CreateAccountStatus.State' \
      --output text)

    if [[ "$STATUS" == "SUCCEEDED" ]]; then
      break
    elif [[ "$STATUS" == "FAILED" ]]; then
      echo "Account creation failed!"
      exit 1
    fi
    echo "Still creating ($STATUS)..."
    sleep 10
  done

  ACCOUNT_ID=$(aws organizations describe-create-account-status \
    --create-account-request-id "$REQUEST_ID" \
    --query 'CreateAccountStatus.AccountId' \
    --output text)

  echo "$STAGE account ID: $ACCOUNT_ID"
  echo "$STAGE: $ACCOUNT_ID" >> created-accounts.txt
}

# Assign SSO access to user for each account
assign_user_access() {
  STAGE=$1
  ACCOUNT_ID=$2
  INSTANCE_ARN=$(aws sso-admin list-instances --query 'Instances[0].InstanceArn' --output text)

  # Find or create permission set
  PERMISSION_SET_ARN=$(aws sso-admin list-permission-sets \
    --instance-arn "$INSTANCE_ARN" \
    --query "PermissionSets[?contains(@, '$PERMISSION_SET_NAME')]" \
    --output text)

  if [[ -z "$PERMISSION_SET_ARN" ]]; then
    echo "Creating permission set: $PERMISSION_SET_NAME"
    PERMISSION_SET_ARN=$(aws sso-admin create-permission-set \
      --name "$PERMISSION_SET_NAME" \
      --instance-arn "$INSTANCE_ARN" \
      --session-duration "PT8H" \
      --managed-policies "arn:aws:iam::aws:policy/AdministratorAccess" \
      --description "Admin access for all stages" \
      --query 'PermissionSet.PermissionSetArn' \
      --output text)
  fi

  echo "Assigning user $ADMIN_NAME to account $STAGE ($ACCOUNT_ID)"
  aws sso-admin create-account-assignment \
    --instance-arn "$INSTANCE_ARN" \
    --target-id "$ACCOUNT_ID" \
    --target-type AWS_ACCOUNT \
    --permission-set-arn "$PERMISSION_SET_ARN" \
    --principal-type USER \
    --principal-id "$ADMIN_NAME"
}

# Main execution
create_account "dev"
create_account "prod"

# Read newly created account IDs from file and assign access
while read -r LINE; do
  STAGE=$(echo "$LINE" | cut -d: -f1 | xargs)
  ACCOUNT_ID=$(echo "$LINE" | cut -d: -f2 | xargs)
  assign_user_access "$STAGE" "$ACCOUNT_ID"
done < created-accounts.txt

echo "✅ All accounts created and access granted."
