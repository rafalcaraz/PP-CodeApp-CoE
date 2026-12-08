"""Offline schema checks: python -m unittest discover -s scripts -p test_attestation_schema.py."""

from pathlib import Path
import unittest
import xml.etree.ElementTree as ET


SOURCE = Path(__file__).resolve().parents[1] / "solution" / "maker-attestation" / "src"


def entity(name):
    return ET.parse(SOURCE / "Entities" / name / "Entity.xml").getroot().find("./EntityInfo/entity")


def columns(table):
    return {column.findtext("LogicalName"): column for column in table.findall("./attributes/attribute")}


class AttestationSchemaTests(unittest.TestCase):
    def test_only_two_owned_tables_and_no_application_or_flow_components(self):
        manifest = ET.parse(SOURCE / "Other" / "Solution.xml")
        roots = manifest.findall("./SolutionManifest/RootComponents/RootComponent")
        self.assertEqual(
            {(root.get("type"), root.get("schemaName"), root.get("behavior")) for root in roots if root.get("type") == "1"},
            {("1", "msftcsa_attestationcampaign", "0"), ("1", "msftcsa_attestationitem", "0")},
        )
        self.assertEqual({root.get("type") for root in roots}, {"1", "20", "91", "92"})
        self.assertEqual(len([root for root in roots if root.get("type") == "1"]), 2)
        self.assertEqual(len([root for root in roots if root.get("type") == "20"]), 2)
        self.assertEqual(len([root for root in roots if root.get("type") == "91"]), 1)
        self.assertEqual(len([root for root in roots if root.get("type") == "92"]),
                         len(list((SOURCE / "SdkMessageProcessingSteps").glob("*.xml"))))
        self.assertEqual(
            {path.name for path in (SOURCE / "Entities").iterdir() if path.is_dir()},
            {"msftcsa_AttestationCampaign", "msftcsa_AttestationItem"},
        )
        self.assertFalse((SOURCE / "Workflows").exists())
        self.assertFalse((SOURCE / "CanvasApps").exists())
        for name in ("msftcsa_AttestationCampaign", "msftcsa_AttestationItem"):
            self.assertEqual(entity(name).findtext("OwnershipTypeMask"), "UserOwned")
        self.assertEqual(
            manifest.findtext("./SolutionManifest/Publisher/CustomizationPrefix"), "msftcsa",
        )
        self.assertEqual(
            manifest.findall("./SolutionManifest/MissingDependencies/MissingDependency"), [],
        )

    def test_unexecuted_query_does_not_require_fabricated_result_metadata(self):
        campaign = columns(entity("msftcsa_AttestationCampaign"))
        for name in ("msftcsa_capturedon", "msftcsa_expecteditems"):
            self.assertEqual(campaign[name].findtext("RequiredLevel"), "none")
        self.assertEqual(campaign["msftcsa_capturediso"].findtext("RequiredLevel"), "none")
        self.assertEqual(campaign["msftcsa_capturediso"].findtext("MaxLength"), "24")
        self.assertEqual(campaign["msftcsa_expecteditems"].findtext("MinValue"), "0")
        self.assertEqual(campaign["msftcsa_querydefinition"].findtext("MaxLength"), "1048576")
        self.assertEqual(campaign["msftcsa_querytext"].findtext("MaxLength"), "100000")
        mode = campaign["msftcsa_populationmode"]
        self.assertEqual(mode.findtext("RequiredLevel"), "required")
        self.assertEqual(
            {option.get("value") for option in mode.findall("./optionset/options/option")},
            {"937670000", "937670001"},
        )

    def test_request_and_response_cycle_uniqueness_are_database_keys(self):
        campaign = entity("msftcsa_AttestationCampaign")
        item = entity("msftcsa_AttestationItem")
        self.assertEqual(
            [key.findtext("EntityKeyAttributes/AttributeName") for key in campaign.findall("./EntityKeys/EntityKey")],
            ["msftcsa_requestkey"],
        )
        self.assertEqual(len(item.findall("./EntityKeys/EntityKey")), 1)
        self.assertEqual(
            {column.text for column in item.findall("./EntityKeys/EntityKey/EntityKeyAttributes/AttributeName")},
            {"msftcsa_assignmentkey", "msftcsa_campaign", "msftcsa_cycle"},
        )
        self.assertEqual(columns(item)["msftcsa_cycle"].findtext("MinValue"), "1")
        self.assertEqual(columns(item)["msftcsa_decision"].findtext("RequiredLevel"), "none")

    def test_campaign_deletion_cannot_cascade_away_response_history(self):
        relationships = ET.parse(SOURCE / "Other" / "Relationships" / "msftcsa_AttestationCampaign.xml")
        campaign = relationships.find("./EntityRelationship")
        self.assertEqual(campaign.findtext("ReferencingAttributeName"), "msftcsa_Campaign")
        self.assertEqual(campaign.findtext("CascadeDelete"), "Restrict")
        users = ET.parse(SOURCE / "Other" / "Relationships" / "SystemUser.xml")
        respondent = [
            relationship for relationship in users.findall("./EntityRelationship")
            if relationship.findtext("ReferencingAttributeName") == "msftcsa_SubmittedBy"
        ]
        self.assertEqual(len(respondent), 1)
        self.assertEqual(respondent[0].findtext("CascadeDelete"), "RemoveLink")

    def test_roles_are_unassigned_and_maker_can_only_read_write_owned_items(self):
        roles = [ET.parse(path).getroot() for path in (SOURCE / "Roles").glob("*.xml")]
        self.assertEqual({role.get("name") for role in roles},
                         {"Maker Attestation Administrator", "Maker Attestation Maker"})
        for role in roles:
            self.assertEqual(role.findtext("IsAutoAssigned"), "0")
            actual = {(privilege.get("name"), privilege.get("level"))
                      for privilege in role.findall("./RolePrivileges/RolePrivilege")}
            if role.get("name") == "Maker Attestation Maker":
                self.assertEqual(actual, {
                    ("prvReadmsftcsa_AttestationItem", "Basic"),
                    ("prvWritemsftcsa_AttestationItem", "Basic"),
                })
            else:
                self.assertEqual(actual, {
                    ("prv" + action + "msftcsa_Attestation" + table, "Global")
                    for action in ("Create", "Read", "Write", "Delete", "Append", "AppendTo", "Assign", "Share")
                    for table in ("Campaign", "Item")
                })

    def test_single_unbound_json_action_has_a_signed_sandbox_implementation(self):
        apis = list((SOURCE / "customapis").glob("*/customapi.xml"))
        self.assertEqual(len(apis), 1)
        api = ET.parse(apis[0]).getroot()
        self.assertEqual(api.get("uniquename"), "msftcsa_Attestation")
        for field in ("bindingtype", "isfunction", "isprivate", "allowedcustomprocessingsteptype"):
            self.assertEqual(api.findtext(field), "0")
        for folder, element, parameter in (
            ("customapirequestparameters", "customapirequestparameter", "Request"),
            ("customapiresponseproperties", "customapiresponseproperty", "Response"),
        ):
            files = list((apis[0].parent / folder).glob("*/*.xml"))
            self.assertEqual(len(files), 1)
            definition = ET.parse(files[0]).getroot()
            self.assertEqual(definition.tag, element)
            self.assertEqual(definition.get("uniquename"), parameter)
            self.assertEqual(definition.findtext("type"), "10")
            if parameter == "Request":
                self.assertEqual(definition.findtext("isoptional"), "0")
        assemblies = list((SOURCE / "PluginAssemblies").glob("*/*.dll.data.xml"))
        self.assertEqual(len(assemblies), 1)
        assembly = ET.parse(assemblies[0]).getroot()
        self.assertTrue(assemblies[0].with_suffix("").with_suffix("").is_file())
        self.assertEqual(assembly.findtext("IsolationMode"), "2")
        self.assertEqual(assembly.findtext("SourceType"), "0")
        types = {plugin.get("Name"): plugin.get("PluginTypeId")
                 for plugin in assembly.findall("./PluginTypes/PluginType")}
        self.assertEqual(set(types), {"MakerAttestation.AttestationPlugin", "MakerAttestation.WriteGuard"})
        self.assertEqual(api.findtext("./plugintypeid/plugintypeexportkey"),
                         types["MakerAttestation.AttestationPlugin"])

    def test_all_direct_mutation_guards_are_synchronous_and_caller_context(self):
        tables = {"msftcsa_attestationcampaign", "msftcsa_attestationitem"}
        coverage = {table: set() for table in tables}
        for path in (SOURCE / "SdkMessageProcessingSteps").glob("*.xml"):
            step = ET.parse(path).getroot()
            table = step.findtext("PrimaryEntity")
            self.assertIn(table, tables)
            self.assertEqual(step.findtext("Mode"), "0")
            self.assertEqual(step.findtext("Stage"), "20")
            self.assertEqual(step.findtext("Rank"), "1")
            self.assertFalse(step.findtext("FilteringAttributes"))
            self.assertFalse(step.findtext("ImpersonatingUserIdName"))
            self.assertTrue(step.findtext("PluginTypeName").startswith("MakerAttestation.WriteGuard,"))
            message = step.get("Name").split(":")[-1]
            coverage[table].add(message)
        for messages in coverage.values():
            self.assertTrue({"Create", "Update", "Delete", "Assign", "SetState"} <= messages)


if __name__ == "__main__":
    unittest.main()
