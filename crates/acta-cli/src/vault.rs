//! `acta mcp vault`: the vault's MCP server (ADR 0018, 7), a third server
//! of the Acta plugin. It only maps MCP calls to pipe requests: the app
//! answers them (it holds the vault), and `acta-browser` words the
//! replies. No tool here returns a sealed value; none exists that could.
//!
//! Windows only for now, like the agent browser it signs in with.

use std::sync::{Arc, Mutex};

use acta_browser::args::{Reply, Request, VaultListArgs};
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{CallToolResult, Implementation, ServerCapabilities, ServerConfig};
use rmcp::{ServerHandler, ServiceExt, tool, tool_handler, tool_router};

use crate::browser::{Link, always_load, result};
use crate::open::Opener;

/// Under 400 characters (ADR 0018, 7).
pub const INSTRUCTIONS: &str = "Acta's vault: credentials the user shares with Claude Code. You never see a value: vault_list names the entries; to sign in, the browser's fill_credential fills a field on the entry's sites, and the user may be asked to allow it in Acta. Access, uses and sites are set by the user in Acta only; when an entry is missing, ask them.";

/// Elsewhere than Windows: one line for every call.
pub const UNSUPPORTED: &str = "Acta's vault is not available to Claude Code on this OS yet";

#[derive(Clone)]
pub struct VaultServer {
    link: Arc<Mutex<Link>>,
    tool_router: ToolRouter<VaultServer>,
}

impl VaultServer {
    pub fn new(opener: Opener) -> Self {
        let mut router = Self::tool_router();
        for route in router.map.values_mut() {
            let mut schema = serde_json::Value::Object((*route.attr.input_schema).clone());
            crate::mcp::inline_defs(&mut schema);
            crate::mcp::compact_schema(&mut schema);
            if let serde_json::Value::Object(o) = schema {
                route.attr.input_schema = Arc::new(o);
            }
        }
        Self {
            link: Arc::new(Mutex::new(Link::new(opener))),
            tool_router: router,
        }
    }

    async fn call(&self, req: Request) -> CallToolResult {
        if cfg!(not(windows)) {
            return result(Reply::err(UNSUPPORTED));
        }
        result(crate::browser::call(&self.link, req).await)
    }
}

#[tool_router]
impl VaultServer {
    #[tool(
        name = "vault_list",
        description = "Call before signing in: the vault entries shared with Claude Code here (ids, titles, usernames, sites, allowed uses), never their values.",
        annotations(read_only_hint = true),
        meta = always_load()
    )]
    async fn vault_list(&self, Parameters(a): Parameters<VaultListArgs>) -> CallToolResult {
        self.call(Request::VaultList(a)).await
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for VaultServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("acta-vault", acta_core::VERSION))
            .with_instructions(INSTRUCTIONS)
    }
}

/// Serves on stdin/stdout until the client closes the connection.
pub fn serve(opener: Opener) -> Result<(), String> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    runtime.block_on(async {
        let service = VaultServer::new(opener)
            .serve(rmcp::transport::stdio())
            .await
            .map_err(|e| e.to_string())?;
        service.waiting().await.map_err(|e| e.to_string())?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn instructions_stay_short() {
        assert!(INSTRUCTIONS.len() < 400, "{}", INSTRUCTIONS.len());
    }

    #[tokio::test]
    async fn over_limit_fields_never_leave_the_process() {
        let server = VaultServer::new(Opener {
            config: None,
            dev: true,
            refusal: Some("no store in this test"),
        });
        let r = server
            .call(Request::VaultList(VaultListArgs {
                level: None,
                query: Some("a".repeat(201)),
            }))
            .await;
        let v = serde_json::to_value(&r).unwrap();
        assert_eq!(v["isError"], true);
        let text = v["content"][0]["text"].as_str().unwrap();
        if cfg!(windows) {
            assert!(text.contains("at most 200"), "{text}");
        } else {
            assert_eq!(text, UNSUPPORTED);
        }
    }
}
