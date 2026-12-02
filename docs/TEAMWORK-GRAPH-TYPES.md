# Teamwork Graph: nama tipe yang benar (cek 2 Des 2026)

Sumber utama: **SDL live situs dev** `GET https://honeyloft-dev.atlassian.net/gateway/api/graphql/twg/schema`
(200, ~173 KB, diambil via browser yang login), plus dokumen developer.atlassian.com:
- https://developer.atlassian.com/platform/teamwork-graph/curated-queries/ (update 25 Sep 2026)
- https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/
- https://developer.atlassian.com/platform/teamwork-graph/scopes/
- https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/
- https://developer.atlassian.com/platform/teamwork-graph/api-reference/relationship-types/overview/

Status API: **Preview** (skema bisa berubah). Kode TIDAK diubah oleh catatan ini.

## 1. Curated query yang dipakai WhyLine (SDL live)

| Field (Query) | Argumen | Node (union) |
| --- | --- | --- |
| `confluencePageContributors` | `id: ID!, first: Int, after: String` | `ConfluencePageContributorsResponse = AtlassianUser` |
| `confluencePageCreator` | `id: ID!, first, after` | (user) |
| `confluencePageOwners` | `id: ID!, first, after` | (user) |
| `jiraWorkItemLinkedExternalPullRequests` | `id: ID!, first, after` | `JiraWorkItemLinkedExternalPullRequestsResponse = ExternalPullRequest` |
| `atlassianUserInTeams` | `userId: ID!, first, after` | `AtlassianUserInTeamsResponse = AtlassianTeam` |
| `atlassianTeamMembers` | `teamAri: ID!, first, after` | (user) |

Semua berbentuk Relay connection: `edges { cursor node } pageInfo`. Maks/default 25 per halaman.

Nama field query di `src/forge/adapters.js` **sudah benar**.

## 2. TEMUAN PENTING: nama fragment di kode SALAH

| Di kode sekarang | Di SDL live | Akibat |
| --- | --- | --- |
| `... on AtlassianAccountUser { id name }` | **`AtlassianUser`** (tidak ada `AtlassianAccountUser`) | validasi GraphQL gagal / people kosong |
| `... on TeamV2 { id displayName }` | **`AtlassianTeam`** (tidak ada `TeamV2`) | teams kosong |
| `... on ExternalPullRequest { id displayName url status }` | `ExternalPullRequest` benar | OK |

Field tersedia (SDL live):
- `AtlassianUser implements Node & User`: `accountId: ID!`, `email: String`, `id: ID!`, `name: String`
- `AtlassianTeam implements Node`: `id`, `displayName`, `description`, `organizationId`, `profileUrl`, `smallAvatarImageUrl`, `largeAvatarImageUrl`, ...
- `ExternalPullRequest implements Node`: `id`, `title`, `displayName`, `displayId`, `url`, `status: ExternalPullRequestStatus`, `author: User`, `createdAt`, `lastUpdatedAt`, `repositoryId`, `reviewers`, `provider`, `commentCount`, ...

Usulan perbaikan (untuk build berikutnya, belum diterapkan):
```graphql
... on AtlassianUser { id accountId name }
... on AtlassianTeam { id displayName profileUrl }
... on ExternalPullRequest { id title displayName url status }
```

## 3. Nama tipe objek (docs, PascalCase)

Jira: `JiraWorkItem`, `JiraWorkItemComment`, `JiraSpace`, `JiraBoard`, `JiraSprint`, `JiraVersion`, ...
Confluence: `ConfluencePage`, `ConfluenceBlogPost`, `ConfluenceComment`, `ConfluenceSpace`, `ConfluenceWhiteboard`, ...
Atlassian: `AtlassianUser`, `AtlassianTeam`, `AtlassianGoal`, `AtlassianProject`, ...
External: `ExternalPullRequest`, `ExternalRepository`, `ExternalCommit`, `ExternalBranch`, `ExternalDeployment`, `ExternalDesign`, ...

Relasi Cypher (snake_case) contoh: `atlassian_user_is_in_atlassian_team`, `atlassian_user_assigned_jira_work_item`,
`jira_space_has_jira_work_item`; "Atlassian user contributed to / created / owns Confluence page" (label Cypher persis belum dicek).
Aplikasi baru tidak boleh raw `cypherQuery`; pakai curated query (di atas) atau persisted query via `customQuery`.

## 4. Scope manifest (pola `read:graph:<object>:<product>`)

Contoh dari docs: `read:graph:user:atlassian`, `read:graph:team:atlassian`, `read:graph:page:confluence`,
`read:graph:issue:jira`, `read:graph:pull-request:external`. Scope yang kurang **tidak** memberi error: tipe objek
dibuang diam-diam (hasil kosong); scope kurang di hop tengah mengosongkan seluruh traversal. Admin harus menyetujui scope.

## 5. Format ARI

- Umum: `ari:cloud:{app}:{cloudId}:{type}/{id}`
- User: `ari:cloud:identity::user/{accountId}`; Team: `ari:cloud:identity::team/{teamId}`
- Jira issue: `ari:cloud:jira:{cloudId}:issue/{id}`
- Confluence page: `ari:cloud:confluence:{cloudId}:page/{id}`
- cloudId situs dev: `6334931c-ebde-414d-ae67-c78859749d50` (dari `/_edge/tenant_info`)

## 6. API Forge

Backend: `api.asUser().requestTeamworkGraph(query, variables)` (`@forge/api`); frontend: `requestTeamworkGraph` (`@forge/bridge`).
Halaman `developer.atlassian.com/platform/forge/apis-reference/teamwork-graph-api/` = 404 (signature resmi belum dicek dari referensi).
