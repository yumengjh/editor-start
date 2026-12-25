//! The [`Grant`](crate::policy::Grant) of an agent at the door of the endpoint.

use std::net::IpAddr;

use crate::http::{Gate, Refusal};
use crate::policy::{Action, Limiter};
use crate::Agent;

/// What a tool is for. `None`: every agent may use it.
pub type Needs = (String, Option<Action>);

/// Lets in who may come in, and offers the tools that may be of use. What a
/// tool then does with a document is decided again, for that document.
pub struct Permissions {
    limiter: Limiter,
    tools: Vec<Needs>,
}

impl Permissions {
    /// A tool that is not in the list is offered to nobody.
    pub fn new(tools: impl IntoIterator<Item = Needs>) -> Self {
        Self { limiter: Limiter::new(), tools: tools.into_iter().collect() }
    }
}

impl Gate for Permissions {
    fn allowed(&self, agent: &Agent, from: Option<IpAddr>, now: i64) -> Result<(), Refusal> {
        let grant = &agent.grant;
        if grant.expired(now) {
            return Err(Refusal::Expired);
        }
        if grant.bound() && !from.is_some_and(|ip| grant.allows_from(ip)) {
            return Err(Refusal::Elsewhere);
        }
        let taken = self.limiter.take(&agent.id, grant.limits().per_minute, now);
        taken.map_err(|seconds| Refusal::TooMany { seconds })
    }

    fn left(&self, agent: &Agent, now: i64) -> Option<u32> {
        Some(self.limiter.left(&agent.id, agent.grant.limits().per_minute, now))
    }

    fn tool(&self, agent: &Agent, tool: &str, now: i64) -> bool {
        let found = self.tools.iter().find(|(name, _)| name == tool);
        found.is_some_and(|(_, needs)| needs.is_none_or(|action| agent.grant.might(action, now)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::policy::Grant;

    const NOW: i64 = 1_800_000_000_000;

    fn agent(grant: &str) -> Agent {
        let grant = Grant::parse(grant).unwrap_or_default();
        Agent { id: "a".into(), name: "A".into(), place: "me/".into(), wrapped: Vec::new(), grant }
    }

    fn gate() -> Permissions {
        let needs = [
            ("get_status", None),
            ("read", Some(Action::Read)),
            ("edit", Some(Action::BlocksEdit)),
            ("erase", Some(Action::ItemsErase)),
        ];
        Permissions::new(needs.map(|(name, needs)| (name.to_owned(), needs)))
    }

    fn offered(grant: &str) -> Vec<&'static str> {
        let (gate, agent) = (gate(), agent(grant));
        let names = ["get_status", "read", "edit", "erase", "unknown"];
        names.into_iter().filter(|name| gate.tool(&agent, name, NOW)).collect()
    }

    #[test]
    fn offers_what_may_be_of_use() {
        assert_eq!(offered(r#"{"preset":"read"}"#), ["get_status", "read"]);
        assert_eq!(offered(r#"{"preset":"ask"}"#), ["get_status", "read", "edit"]);
        // In one folder only, and named; `*` does not open what no preset allows.
        let one = r#"{"preset":"read","rules":[{"in":{"folders":["f"]},"set":{"blocks.edit":"auto"}}]}"#;
        assert_eq!(offered(one), ["get_status", "read", "edit"]);
        assert_eq!(offered(r#"{"preset":"free","rules":[{"set":{"*":"auto"}}]}"#), ["get_status", "read", "edit"]);
        let erase = r#"{"preset":"free","rules":[{"in":{"items":["i"]},"set":{"items.erase":"ask"}}]}"#;
        assert_eq!(offered(erase), ["get_status", "read", "edit", "erase"]);
        assert_eq!(offered(r#"{"preset":"free","rules":[{"set":{"read":"no"}}]}"#), ["get_status"]);
        assert_eq!(offered("broken"), ["get_status"]);
        // A rule that is over offers nothing.
        let over = r#"{"preset":"read","rules":[{"set":{"blocks.edit":"auto"},"until":"2020-01-01"}]}"#;
        assert_eq!(offered(over), ["get_status", "read"]);
    }

    #[test]
    fn whoever_is_not_where_the_key_is_for_stays_outside() {
        let (gate, here) = (gate(), agent(r#"{"preset":"read","from":["203.0.113.0/24"]}"#));
        let from = |ip: &str| ip.parse::<IpAddr>().ok();
        assert_eq!(gate.allowed(&here, from("203.0.113.9"), NOW), Ok(()));
        assert_eq!(gate.allowed(&here, from("::ffff:203.0.113.9"), NOW), Ok(()));
        assert_eq!(gate.allowed(&here, from("198.51.100.1"), NOW), Err(Refusal::Elsewhere));
        // Not known: that is not from there.
        assert_eq!(gate.allowed(&here, None, NOW), Err(Refusal::Elsewhere));
        assert_eq!(gate.allowed(&agent(r#"{"preset":"read"}"#), None, NOW), Ok(()));
    }

    #[test]
    fn what_is_over_or_broken_stays_outside_and_the_rest_is_counted() {
        let gate = gate();
        for grant in [r#"{"preset":"free","expires":"2020-01-01"}"#, "broken", r#"{"preset":"all"}"#] {
            assert_eq!(gate.allowed(&agent(grant), None, NOW), Err(Refusal::Expired));
        }
        let two = agent(r#"{"preset":"read","limits":{"perMinute":2}}"#);
        assert_eq!(gate.left(&two, NOW), Some(2));
        assert_eq!(gate.allowed(&two, None, NOW), Ok(()));
        assert_eq!(gate.allowed(&two, None, NOW + 1000), Ok(()));
        assert_eq!(gate.left(&two, NOW + 1000), Some(0));
        assert_eq!(gate.allowed(&two, None, NOW + 1000), Err(Refusal::TooMany { seconds: 59 }));
        assert_eq!(gate.allowed(&two, None, NOW + 60_000), Ok(()));
    }
}
