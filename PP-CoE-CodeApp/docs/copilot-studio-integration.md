# CoE Assistant retirement

The embedded CoE Assistant was removed after its `msftcsa_PPCoEAgent`
agent was deleted from the source environment.

The app no longer includes the floating chat launcher, conversation UI,
chat hook, service wrapper, or `copilotStudioAssistant` feature flag.
Previously saved browser preferences cannot re-enable the assistant.

The dedicated `shared_microsoftcopilotstudio` connector registration,
generated client/schema, and `msftcsa_PPCopilotStudio` solution reference
have also been removed. Both managed and unmanaged solution sources omit
the retired agent and its topics and knowledge components, so future
packages do not reintroduce them. The standalone `agent-knowledge/` folder
is archived reference material, not a runtime or packaging dependency.

This does not remove the Agents inventory, agent detail pages, skills
viewer, Copilot Studio consumption reporting, or portal links for other
tenant agents. Those features use the admin and Dataverse integrations,
not the retired assistant connector.

These are source changes only. Updating an installed app still requires
an explicitly authorized publish and solution deployment following
[`solution/README.md`](../../solution/README.md). No environment connection
or other cloud component is deleted by this source cleanup.
