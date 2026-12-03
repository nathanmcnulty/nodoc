targetScope = 'resourceGroup'

@description('Azure region approved for private capture.')
param location string = resourceGroup().location

@description('Globally unique storage account name, 3-24 lowercase letters and digits.')
@minLength(3)
@maxLength(24)
param storageAccountName string

@description('Globally unique Key Vault name.')
@minLength(3)
@maxLength(24)
param vaultName string

@description('Prefix for resource names within the resource group.')
@minLength(2)
@maxLength(30)
param namePrefix string

@description('Approved publicly pullable capture image, pinned by digest. Build source is in this directory; no image is automatically published.')
param captureImage string

@description('SHA-256 of the explicitly approved private plan staged in Blob storage.')
@minLength(64)
@maxLength(64)
param capturePlanDigest string

@description('Opt in to paid Log Analytics ingestion. Private evidence and bounded driver diagnostics remain in Blob either way.')
param enableLogAnalytics bool = false

@description('Public passkey credential record (credentialId, userHandle, userName, keyVault reference). It must not contain private key material; signing stays in Key Vault.')
@secure()
param passkeyCredential string = ''

@description('Name of the non-exportable Key Vault key registered as the lab account passkey. The job identity may only sign with this key.')
param passkeyKeyName string = ''

@description('Object ID of the GitHub OIDC service principal allowed to start this job and read its executions. Empty grants nothing.')
param starterPrincipalId string = ''

@description('Disable the Chromium sandbox only if the hosting platform cannot provide the namespaces it requires.')
param browserNoSandbox bool = false

var containerName = 'capture-private'
var blobDataContributorRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
var blobDataReaderRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1')
var keyVaultCryptoUserRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '12338af0-0e69-4776-bea7-57ae8d297424')
var jobsOperatorRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'b9a307c4-5aa3-4b52-ba60-2b17c136cd7b')
var passkeyEnabled = !empty(passkeyCredential) && !empty(passkeyKeyName)

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${namePrefix}-identity'
  location: location
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageAccountName
  location: location
  kind: 'StorageV2'
  sku: {
    name: 'Standard_LRS'
  }
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    isVersioningEnabled: true
    deleteRetentionPolicy: {
      enabled: true
      days: 30
    }
    containerDeleteRetentionPolicy: {
      enabled: true
      days: 30
    }
  }
}

resource container 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: containerName
  properties: {
    publicAccess: 'None'
  }
}

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: vaultName
  location: location
  properties: {
    tenantId: tenant().tenantId
    sku: {
      family: 'A'
      name: 'standard'
    }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    accessPolicies: []
  }
}

resource storageAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: container
  name: guid(container.id, identity.id, blobDataContributorRole)
  properties: {
    roleDefinitionId: blobDataContributorRole
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource passkeyKey 'Microsoft.KeyVault/vaults/keys@2023-07-01' existing = if (passkeyEnabled) {
  parent: vault
  name: passkeyKeyName
}

resource passkeySigning 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (passkeyEnabled) {
  scope: passkeyKey
  name: guid(vault.id, passkeyKeyName, identity.id, keyVaultCryptoUserRole)
  properties: {
    roleDefinitionId: keyVaultCryptoUserRole
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = if (enableLogAnalytics) {
  name: '${namePrefix}-logs'
  location: location
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
  }
}

resource environment 'Microsoft.App/managedEnvironments@2025-01-01' = {
  name: '${namePrefix}-env'
  location: location
  properties: {
    appLogsConfiguration: enableLogAnalytics ? {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs!.properties.customerId
        sharedKey: logs!.listKeys().primarySharedKey
      }
    } : {
      // Omitted destination disables app log streaming; 'none' is rejected by the API.
      destination: null
    }
  }
}

resource job 'Microsoft.App/jobs@2025-01-01' = {
  name: '${namePrefix}-job'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identity.id}': {}
    }
  }
  properties: {
    environmentId: environment.id
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 3600
      replicaRetryLimit: 0
      manualTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
      }
      secrets: passkeyEnabled ? [
        {
          name: 'passkey-credential'
          value: passkeyCredential
        }
      ] : []
    }
    template: {
      containers: [
        {
          name: 'capture'
          image: captureImage
          resources: {
            cpu: json('2.0')
            memory: '4Gi'
          }
          env: concat([
            {
              name: 'AZURE_CLIENT_ID'
              value: identity.properties.clientId
            }
            {
              name: 'CAPTURE_BLOB_SERVICE_URL'
              value: storage.properties.primaryEndpoints.blob
            }
            {
              name: 'CAPTURE_BLOB_CONTAINER'
              value: container.name
            }
            {
              name: 'CAPTURE_PLAN_DIGEST'
              value: capturePlanDigest
            }
            {
              name: 'CAPTURE_KEY_VAULT_URI'
              value: vault.properties.vaultUri
            }
            {
              name: 'CAPTURE_BROWSER_NO_SANDBOX'
              value: browserNoSandbox ? '1' : '0'
            }
          ], passkeyEnabled ? [
            {
              name: 'CAPTURE_PASSKEY_CREDENTIAL'
              secretRef: 'passkey-credential'
            }
          ] : [])
        }
      ]
    }
  }
}

resource jobStarter 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(starterPrincipalId)) {
  scope: job
  name: guid(job.id, starterPrincipalId, jobsOperatorRole)
  properties: {
    roleDefinitionId: jobsOperatorRole
    principalId: starterPrincipalId
    principalType: 'ServicePrincipal'
  }
}

// The rotation runner only reads the staged plan and per-run claim/outcome receipts, never archives.
resource starterReceiptReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(starterPrincipalId)) {
  scope: container
  name: guid(container.id, starterPrincipalId, blobDataReaderRole)
  properties: {
    roleDefinitionId: blobDataReaderRole
    principalId: starterPrincipalId
    principalType: 'ServicePrincipal'
    conditionVersion: '2.0'
    condition: '((!(ActionMatches{\'Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read\'})) OR (@Resource[Microsoft.Storage/storageAccounts/blobServices/containers/blobs:path] StringLike \'plans/*\' OR @Resource[Microsoft.Storage/storageAccounts/blobServices/containers/blobs:path] StringLike \'runs/*/started.json\' OR @Resource[Microsoft.Storage/storageAccounts/blobServices/containers/blobs:path] StringLike \'runs/*/completed.json\'))'
  }
}

output jobId string = job.id
output jobName string = job.name
output blobContainerName string = container.name
output managedIdentityClientId string = identity.properties.clientId
output keyVaultUri string = vault.properties.vaultUri
