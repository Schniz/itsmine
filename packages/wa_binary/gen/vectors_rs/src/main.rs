// Reads a spec (JSON array of named nodes) on stdin, prints a JSON array of
// { name, hex } where hex is upstream `marshal` output (format byte included),
// after checking that upstream `unpack` + `unmarshal_ref` reads it back.
use std::io::Read;

use serde_json::{json, Value};
use wacore_binary::marshal::{marshal, unmarshal_ref};
use wacore_binary::node::{Attrs, Node, NodeContent};
use wacore_binary::util::unpack;

fn build(v: &Value) -> Node {
    let tag = v["tag"].as_str().expect("tag").to_string();
    let mut attrs = Attrs::new();
    for pair in v["attrs"].as_array().expect("attrs") {
        let k = pair[0].as_str().expect("key").to_string();
        let val = pair[1].as_str().expect("value").to_string();
        attrs.push(k, val);
    }
    let content = match v.get("content") {
        None | Some(Value::Null) => None,
        Some(c) if c.get("fill").is_some() => {
            let len = c["len"].as_u64().expect("len") as usize;
            let fill = c["fill"].as_u64().expect("fill") as u8;
            Some(NodeContent::Bytes(vec![fill; len]))
        }
        Some(c) if c.get("children").is_some() => Some(NodeContent::Nodes(
            c["children"].as_array().expect("children").iter().map(build).collect(),
        )),
        Some(other) => panic!("unknown content {other}"),
    };
    Node::new(tag, attrs, content)
}

fn main() {
    let mut input = String::new();
    std::io::stdin().read_to_string(&mut input).expect("stdin");
    let specs: Vec<Value> = serde_json::from_str(&input).expect("json");
    let mut out = Vec::new();
    for spec in &specs {
        let name = spec["name"].as_str().expect("name");
        let node = build(&spec["node"]);
        let bytes = marshal(&node).expect("marshal");
        let body = unpack(&bytes).expect("unpack");
        let back = unmarshal_ref(&body).expect("unmarshal_ref");
        assert_eq!(back.tag.as_ref(), node.tag.as_ref(), "tag round trip for {name}");
        let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        out.push(json!({ "name": name, "hex": hex }));
    }
    println!("{}", serde_json::to_string_pretty(&out).expect("json"));
}
