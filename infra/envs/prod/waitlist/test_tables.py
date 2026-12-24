"""waitlist.tf and the code agree on the tables, with no variable between them.

The function reads its tables' names from no variable: the role CI plans with
may not decrypt one, so Lambda shows it none and every plan of production
offered to add them again (#819). The code goes by the function's own name
instead, and these tests hold waitlist.tf to the names the code then asks for.
"""

import base64
import json
import re
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import captcha
import handler

DECLARED = (Path(__file__).parent.parent / "waitlist.tf").read_text()


def resource(kind):
    # tofu fmt closes a resource with the first brace in the first column.
    body = re.search(rf'^resource "{kind}" "waitlist" \{{\n(.*?)^\}}', DECLARED, re.M | re.S).group(1)
    return "\n".join(line for line in body.splitlines() if not line.lstrip().startswith("#"))


def setting(block, key):
    return re.search(rf"^\s*{key}\s*=\s*(.+)$", block, re.M).group(1)


class TableTests(unittest.TestCase):
    def test_the_code_asks_for_the_tables_waitlist_tf_declares(self):
        name = re.search(r'^\s*waitlist_name\s*=\s*"([^"]+)"$', DECLARED, re.M).group(1)
        self.assertEqual("local.waitlist_name", setting(resource("aws_lambda_function"), "function_name"))
        tables = resource("aws_dynamodb_table")
        self.assertEqual('"${local.waitlist_name}${each.value.suffix}"', setting(tables, "name"))
        endings = dict(re.findall(r'(\w+)\s*=\s*\{\s*suffix\s*=\s*"([^"]*)"', tables))
        self.assertEqual({"signups", "challenges"}, set(endings))

        client = Mock()
        with patch.dict("os.environ", {"AWS_LAMBDA_FUNCTION_NAME": name}):
            handler.save(client, "reader@example.org", "en")
            issued = captcha.issue(client, "reader@example.org", "en")
            client.delete_item.return_value = {}
            proof = base64.b64encode(json.dumps({**issued, "number": 0}).encode()).decode()
            captcha.verify(client, proof, "reader@example.org", "en")
        saved, challenged = (call.kwargs["TableName"] for call in client.put_item.call_args_list)
        self.assertEqual(name + endings["signups"], saved)
        self.assertEqual(name + endings["challenges"], challenged)
        self.assertEqual(name + endings["challenges"], client.delete_item.call_args.kwargs["TableName"])
        self.assertNotEqual(saved, challenged)

    def test_the_function_declares_no_variables(self):
        self.assertNotRegex(
            resource("aws_lambda_function"), r"\benvironment\b",
            "CI's plan cannot read a function's variables and would show them as a change every time (#819)",
        )


if __name__ == "__main__":
    unittest.main()
