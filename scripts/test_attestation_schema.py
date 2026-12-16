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
    def test_only_two_owned_tables_and_native_roles_without_custom_runtime(self):
        manifest = ET.parse(SOURCE / "Other" / "Solution.xml")
        roots = manifest.findall("./SolutionManifest/RootComponents/RootComponent")
        self.assertEqual(
            {(root.get("type"), root.get("schemaName"), root.get("behavior")) for root in roots if root.get("type") == "1"},
            {("1", "msftcsa_attestationcampaign", "0"), ("1", "msftcsa_attestationitem", "0")},
        )
        self.assertEqual({root.get("type") for root in roots}, {"1", "20"})
        self.assertEqual(len([root for root in roots if root.get("type") == "20"]), 2)
        self.assertEqual({path.name for path in (SOURCE / "Entities").iterdir() if path.is_dir()},
                         {"msftcsa_AttestationCampaign", "msftcsa_AttestationItem"})
        for folder in ("Workflows", "PluginAssemblies", "SdkMessageProcessingSteps", "customapis", "CanvasApps"):
            self.assertEqual([path for path in (SOURCE / folder).rglob("*") if path.is_file()], [], folder)
        self.assertEqual(list(SOURCE.parent.rglob("*.cs")), [])
        self.assertEqual(list(SOURCE.parent.rglob("*.dll")), [])
        for name in ("msftcsa_AttestationCampaign", "msftcsa_AttestationItem"):
            self.assertEqual(entity(name).findtext("OwnershipTypeMask"), "UserOwned")
        self.assertEqual(manifest.findtext("./SolutionManifest/Publisher/CustomizationPrefix"), "msftcsa")
        self.assertEqual(manifest.findall("./SolutionManifest/MissingDependencies/MissingDependency"), [])

    def test_unexecuted_query_does_not_require_fabricated_result_metadata(self):
        campaign = columns(entity("msftcsa_AttestationCampaign"))
        for name in ("msftcsa_capturedon", "msftcsa_expecteditems", "msftcsa_capturediso"):
            self.assertEqual(campaign[name].findtext("RequiredLevel"), "none")
        self.assertEqual(campaign["msftcsa_capturediso"].findtext("MaxLength"), "24")
        self.assertEqual(campaign["msftcsa_expecteditems"].findtext("MinValue"), "0")
        self.assertEqual(campaign["msftcsa_querydefinition"].findtext("MaxLength"), "1048576")
        self.assertEqual(campaign["msftcsa_querytext"].findtext("MaxLength"), "100000")
        mode = campaign["msftcsa_populationmode"]
        self.assertEqual(mode.findtext("RequiredLevel"), "required")
        self.assertEqual({option.get("value") for option in mode.findall("./optionset/options/option")},
                         {"937670000", "937670001"})

    def test_request_and_response_cycle_uniqueness_are_native_database_keys(self):
        campaign, item = entity("msftcsa_AttestationCampaign"), entity("msftcsa_AttestationItem")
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

    def test_observation_columns_are_plain_app_managed_storage(self):
        item = columns(entity("msftcsa_AttestationItem"))
        for name, length in {
            "msftcsa_retirementobservation": "2000", "msftcsa_responserevision": "36",
            "msftcsa_retirementstate": "20", "msftcsa_observedresponserevision": "36",
        }.items():
            self.assertEqual(item[name].findtext("MaxLength"), length)
            self.assertEqual(item[name].findtext("IsAuditEnabled"), "1")
            self.assertEqual(item[name].findtext("IsSecured"), "0")
        self.assertEqual(item["msftcsa_retirementobservation"].findtext("Type"), "ntext")

    def test_campaign_deletion_cascades_only_its_assignment_history(self):
        relationships = ET.parse(SOURCE / "Other" / "Relationships" / "msftcsa_AttestationCampaign.xml")
        campaign = relationships.find("./EntityRelationship")
        self.assertEqual(campaign.findtext("ReferencingAttributeName"), "msftcsa_Campaign")
        self.assertEqual(campaign.findtext("CascadeDelete"), "Cascade")
        users = ET.parse(SOURCE / "Other" / "Relationships" / "SystemUser.xml")
        respondent = [relationship for relationship in users.findall("./EntityRelationship")
                      if relationship.findtext("ReferencingAttributeName") == "msftcsa_SubmittedBy"]
        self.assertEqual(len(respondent), 1)
        self.assertEqual(respondent[0].findtext("CascadeDelete"), "RemoveLink")

    def test_resource_navigation_is_additive_nullable_item_memo_without_security_changes(self):
        campaign, item = columns(entity("msftcsa_AttestationCampaign")), columns(entity("msftcsa_AttestationItem"))
        self.assertNotIn("msftcsa_resourcenavigation", campaign)
        navigation = item["msftcsa_resourcenavigation"]
        for field, expected in {
            "Type": "ntext", "MaxLength": "2000", "RequiredLevel": "none",
            "IsAuditEnabled": "1", "IsSecured": "0", "ValidForReadApi": "1",
            "ValidForCreateApi": "1", "ValidForUpdateApi": "1",
        }.items():
            self.assertEqual(navigation.findtext(field), expected)

    def test_description_stays_private_and_target_dates_are_optional_native_date_only(self):
        campaign, item = columns(entity("msftcsa_AttestationCampaign")), columns(entity("msftcsa_AttestationItem"))
        self.assertEqual(campaign["msftcsa_description"].findtext("MaxLength"), "20000")
        self.assertNotIn("msftcsa_description", item)
        self.assertNotIn("msftcsa_querydefinition", item)
        for column in (campaign["msftcsa_targetdate"], item["msftcsa_campaigntargetdate"]):
            self.assertEqual(column.findtext("Type"), "datetime")
            self.assertEqual(column.findtext("Format"), "date")
            self.assertEqual(column.findtext("Behavior"), "2")
            self.assertEqual(column.findtext("RequiredLevel"), "none")

    def test_notification_hook_is_optional_campaign_storage_not_maker_data_or_email_automation(self):
        campaign, item = columns(entity("msftcsa_AttestationCampaign")), columns(entity("msftcsa_AttestationItem"))
        for name, length in {"msftcsa_notificationstatus": "40", "msftcsa_notificationrequestkey": "36",
                             "msftcsa_notificationrecipients": "1000000"}.items():
            self.assertEqual(campaign[name].findtext("MaxLength"), length)
            self.assertEqual(campaign[name].findtext("RequiredLevel"), "none")
            self.assertNotIn(name, item)
        self.assertEqual(campaign["msftcsa_notificationrequestedon"].findtext("Type"), "datetime")
        self.assertEqual(campaign["msftcsa_notificationrequestedon"].findtext("RequiredLevel"), "none")
        self.assertNotIn("msftcsa_notificationrequestedon", item)

    def test_manual_outreach_uses_only_two_nullable_bounded_campaign_memos(self):
        campaign, item = columns(entity("msftcsa_AttestationCampaign")), columns(entity("msftcsa_AttestationItem"))
        for name, length in {"msftcsa_emailtemplate": "100000", "msftcsa_manualoutreach": "1000000"}.items():
            self.assertNotIn(name, item)
            for field, expected in {
                "Type": "ntext", "MaxLength": length, "RequiredLevel": "none",
                "IsSecured": "0", "IsAuditEnabled": "0", "ValidForReadApi": "1",
                "ValidForCreateApi": "1", "ValidForUpdateApi": "1",
            }.items():
                self.assertEqual(campaign[name].findtext(field), expected)

    def test_roles_are_unassigned_and_maker_can_only_read_write_owned_items(self):
        roles = [ET.parse(path).getroot() for path in (SOURCE / "Roles").glob("*.xml")]
        self.assertEqual({role.get("name") for role in roles},
                         {"Maker Attestation Administrator", "Maker Attestation Maker"})
        for role in roles:
            self.assertEqual(role.findtext("IsAutoAssigned"), "0")
            actual = {(privilege.get("name"), privilege.get("level"))
                      for privilege in role.findall("./RolePrivileges/RolePrivilege")}
            if role.get("name") == "Maker Attestation Maker":
                self.assertEqual(actual, {("prvReadmsftcsa_AttestationItem", "Basic"),
                                          ("prvWritemsftcsa_AttestationItem", "Basic")})
            else:
                self.assertEqual(actual, {
                    ("prv" + action + "msftcsa_Attestation" + table, "Global")
                    for action in ("Create", "Read", "Write", "Delete", "Append", "AppendTo", "Assign", "Share")
                    for table in ("Campaign", "Item")
                })


if __name__ == "__main__":
    unittest.main()
