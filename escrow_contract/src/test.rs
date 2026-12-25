#![cfg(test)]

extern crate std;

use super::*;
use soroban_sdk::testutils::{storage::Persistent as _, Address as _, Ledger, LedgerInfo};
use soroban_sdk::{token, Address, Env, String, Vec};

fn setup_env() -> Env {
    let env = Env::default();
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000,
        protocol_version: 22,
        sequence_number: 100,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    env
}

fn setup_token<'a>(
    env: &Env,
    admin: &Address,
) -> (Address, token::Client<'a>, token::StellarAssetClient<'a>) {
    let token_address = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let client = token::Client::new(env, &token_address);
    let admin_client = token::StellarAssetClient::new(env, &token_address);
    (token_address, client, admin_client)
}

fn s(env: &Env, v: &str) -> String {
    String::from_str(env, v)
}

fn milestones(env: &Env, vals: &[i128]) -> Vec<i128> {
    let mut out = Vec::new(env);
    for v in vals {
        out.push_back(*v);
    }
    out
}

fn setup_contract(
    env: &Env,
) -> (
    Address,
    EscrowContractClient<'_>,
    Address,
    Address,
    Address,
    Address,
    token::Client<'_>,
    token::StellarAssetClient<'_>,
) {
    env.mock_all_auths();
    let admin = Address::generate(env);
    let client = Address::generate(env);
    let freelancer = Address::generate(env);
    let arbiter = Address::generate(env);
    let contract_id = env.register(EscrowContract, (&admin,));
    let escrow = EscrowContractClient::new(env, &contract_id);
    let (token_addr, token_client, token_admin_client) = setup_token(env, &admin);
    escrow.set_allowed_token(&admin, &token_addr, &true);
    token_admin_client.mint(&client, &10_000);

    (
        contract_id,
        escrow,
        client,
        freelancer,
        arbiter,
        token_addr,
        token_client,
        token_admin_client,
    )
}

fn post_default_job(
    env: &Env,
    escrow: &EscrowContractClient<'_>,
    client: &Address,
    arbiter: &Address,
    token_addr: &Address,
) -> u32 {
    escrow.post_job(
        client,
        arbiter,
        token_addr,
        &s(env, "Website"),
        &s(env, "Build site"),
        &milestones(env, &[300, 400, 300]),
    )
}

#[test]
fn test_1_job_creation_and_escrow_funding() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let _ = freelancer;
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);

    let job = escrow.get_job(&job_id);
    assert_eq!(job.id, 1);
    assert_eq!(job.client, client);
    assert_eq!(job.arbiter, arbiter);
    assert_eq!(job.total_amount, 1000);
    assert_eq!(job.released_amount, 0);
    assert_eq!(job.refunded_amount, 0);
    assert_eq!(job.status, JobStatus::Open);
    assert_eq!(job.milestones.len(), 3);
    assert_eq!(token_client.balance(&client), 9000);
    assert_eq!(token_client.balance(&contract_id), 1000);
    assert_eq!(escrow.get_total(), 1);
}

#[test]
fn test_2_invalid_amount_rejection() {
    let env = setup_env();
    let (_contract_id, escrow, client, _freelancer, arbiter, token_addr, _token_client, _) =
        setup_contract(&env);

    let zero = escrow.try_post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[0]),
    );
    assert_eq!(zero, Err(Ok(EscrowError::InvalidAmount)));

    let negative = escrow.try_post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[-1, 100]),
    );
    assert_eq!(negative, Err(Ok(EscrowError::InvalidAmount)));

    let empty = escrow.try_post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[]),
    );
    assert_eq!(empty, Err(Ok(EscrowError::InvalidMilestones)));
}

#[test]
fn test_3_unsupported_token_rejection() {
    let env = setup_env();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let client = Address::generate(&env);
    let arbiter = Address::generate(&env);
    let contract_id = env.register(EscrowContract, (&admin,));
    let escrow = EscrowContractClient::new(&env, &contract_id);
    let (token_addr, _token_client, token_admin_client) = setup_token(&env, &admin);
    token_admin_client.mint(&client, &1000);
    let res = escrow.try_post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[100]),
    );
    assert_eq!(res, Err(Ok(EscrowError::InvalidToken)));
}

#[test]
fn test_4_client_authorized_hiring() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Assigned);
    assert_eq!(job.freelancer, freelancer);
}

#[test]
fn test_5_freelancer_acceptance() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::InProgress);
}

#[test]
fn test_6_unauthorized_acceptance() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    let stranger = Address::generate(&env);
    let res = escrow.try_accept_assignment(&stranger, &job_id);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
}

#[test]
fn test_7_duplicate_acceptance() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    let res = escrow.try_accept_assignment(&freelancer, &job_id);
    assert_eq!(res, Err(Ok(EscrowError::InvalidState)));
}

#[test]
fn test_8_milestone_sum_validation() {
    let env = setup_env();
    let (contract_id, escrow, client, _freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = escrow.post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[30, 40, 30]),
    );
    let job = escrow.get_job(&job_id);
    assert_eq!(job.total_amount, 100);
    assert_eq!(job.milestones.get(0).unwrap().amount, 30);
    assert_eq!(job.milestones.get(1).unwrap().amount, 40);
    assert_eq!(job.milestones.get(2).unwrap().amount, 30);
    assert_eq!(token_client.balance(&contract_id), 100);
}

#[test]
fn test_9_partial_milestone_payment() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);

    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "ipfs://m1"));
    escrow.approve_milestone(&client, &job_id, &0);

    let job = escrow.get_job(&job_id);
    assert_eq!(job.released_amount, 300);
    assert_eq!(job.current_milestone, 1);
    assert_eq!(job.status, JobStatus::InProgress);
    assert_eq!(token_client.balance(&freelancer), 300);
    assert_eq!(token_client.balance(&contract_id), 700);
}

#[test]
fn test_10_duplicate_milestone_release() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "u"));
    escrow.approve_milestone(&client, &job_id, &0);
    let res = escrow.try_approve_milestone(&client, &job_id, &0);
    assert_eq!(res, Err(Ok(EscrowError::InvalidState)));
}

#[test]
fn test_11_unauthorized_submission() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    let stranger = Address::generate(&env);
    let res = escrow.try_submit_milestone(&stranger, &job_id, &0, &s(&env, "x"));
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
}

#[test]
fn test_12_unauthorized_approval() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "x"));
    let res = escrow.try_approve_milestone(&freelancer, &job_id, &0);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
}

#[test]
fn test_13_cancellation_before_work() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.cancel_job(&client, &job_id);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Cancelled);
    assert_eq!(job.refunded_amount, 1000);
    assert_eq!(token_client.balance(&client), 10_000);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_14_cancellation_after_work_starts() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    let res = escrow.try_cancel_job(&client, &job_id);
    assert_eq!(res, Err(Ok(EscrowError::InvalidState)));
}

#[test]
fn test_15_partial_refund_mutual_cancel() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "m1"));
    escrow.approve_milestone(&client, &job_id, &0); // 300 released
    escrow.mutual_cancel(&client, &freelancer, &job_id);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Cancelled);
    assert_eq!(job.released_amount, 300);
    assert_eq!(job.refunded_amount, 700);
    assert_eq!(token_client.balance(&freelancer), 300);
    assert_eq!(token_client.balance(&client), 9700);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_16_dispute_freeze() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "work"));
    escrow.raise_dispute(&client, &job_id, &0, &s(&env, "bad work"));

    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Disputed);
    let approve = escrow.try_approve_milestone(&client, &job_id, &0);
    assert_eq!(approve, Err(Ok(EscrowError::InvalidState)));
    let cancel = escrow.try_cancel_job(&client, &job_id);
    assert_eq!(cancel, Err(Ok(EscrowError::InvalidState)));
    let mutual = escrow.try_mutual_cancel(&client, &freelancer, &job_id);
    assert_eq!(mutual, Err(Ok(EscrowError::DisputeActive)));
}

#[test]
fn test_17_unauthorized_dispute_resolution() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.raise_dispute(&client, &job_id, &0, &s(&env, "issue"));
    let res = escrow.try_resolve_dispute(&client, &job_id, &500, &500);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
    let res2 = escrow.try_resolve_dispute(&freelancer, &job_id, &500, &500);
    assert_eq!(res2, Err(Ok(EscrowError::Unauthorized)));
    escrow.resolve_dispute(&arbiter, &job_id, &500, &500);
}

#[test]
fn test_18_payment_after_completion_rejection() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = escrow.post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[100]),
    );
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "u"));
    escrow.approve_milestone(&client, &job_id, &0);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Completed);
    let res = escrow.try_submit_milestone(&freelancer, &job_id, &0, &s(&env, "again"));
    assert_eq!(res, Err(Ok(EscrowError::InvalidState)));
}

#[test]
fn test_19_escrow_balance_conservation() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr); // 1000
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "m1"));
    escrow.approve_milestone(&client, &job_id, &0); // 300
    escrow.submit_milestone(&freelancer, &job_id, &1, &s(&env, "m2"));
    escrow.raise_dispute(&client, &job_id, &1, &s(&env, "issue"));
    escrow.resolve_dispute(&arbiter, &job_id, &200, &500);

    let job = escrow.get_job(&job_id);
    assert_eq!(job.total_amount, job.released_amount + job.refunded_amount);
    assert_eq!(job.released_amount, 500);
    assert_eq!(job.refunded_amount, 500);
    assert_eq!(token_client.balance(&freelancer), 500);
    assert_eq!(token_client.balance(&client), 9500);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_20_arithmetic_boundaries() {
    let env = setup_env();
    let (_cid, escrow, client, _freelancer, arbiter, token_addr, _, _token_admin) =
        setup_contract(&env);
    // overflow in milestone sum (validated before transfer)
    let res = escrow.try_post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[i128::MAX, 1]),
    );
    assert_eq!(res, Err(Ok(EscrowError::Overflow)));
    // too many milestones
    let res2 = escrow.try_post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
    );
    assert_eq!(res2, Err(Ok(EscrowError::InvalidMilestones)));
}

#[test]
fn test_21_failed_operation_state_preservation() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    let res = escrow.try_submit_milestone(&freelancer, &job_id, &1, &s(&env, "bad"));
    assert_eq!(res, Err(Ok(EscrowError::InvalidMilestoneIndex)));
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::InProgress);
    assert_eq!(job.current_milestone, 0);
    assert_eq!(token_client.balance(&contract_id), 1000);
    assert_eq!(token_client.balance(&freelancer), 0);
}

#[test]
fn test_22_storage_ttl_behavior() {
    let env = setup_env();
    let (_cid, escrow, client, _freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    let key = (symbol_short!("JOB"), job_id);
    let ttl_initial = env.as_contract(&escrow.address, || env.storage().persistent().get_ttl(&key));
    // Advance ledgers so TTL decays, then read job to trigger extend_ttl.
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_100_000,
        protocol_version: 22,
        sequence_number: 100 + 10_000,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    let _job = escrow.get_job(&job_id);
    let ttl_after = env.as_contract(&escrow.address, || env.storage().persistent().get_ttl(&key));
    assert!(ttl_initial > 0);
    // After decay + read-triggered extend_ttl, TTL should be at least threshold.
    assert!(ttl_after >= JOB_TTL_THRESHOLD);
}

#[test]
fn test_23_multiple_independent_jobs() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job1 = escrow.post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "A"),
        &s(&env, "d"),
        &milestones(&env, &[100]),
    );
    let job2 = escrow.post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "B"),
        &s(&env, "d"),
        &milestones(&env, &[200, 200]),
    );
    assert_eq!(job1, 1);
    assert_eq!(job2, 2);
    assert_eq!(token_client.balance(&contract_id), 500);

    escrow.assign_freelancer(&client, &job2, &freelancer);
    escrow.accept_assignment(&freelancer, &job2);
    escrow.submit_milestone(&freelancer, &job2, &0, &s(&env, "m1"));
    escrow.approve_milestone(&client, &job2, &0);

    let j1 = escrow.get_job(&job1);
    let j2 = escrow.get_job(&job2);
    assert_eq!(j1.status, JobStatus::Open);
    assert_eq!(j2.status, JobStatus::InProgress);
    assert_eq!(j2.released_amount, 200);
    assert_eq!(token_client.balance(&contract_id), 300);
}

#[test]
fn test_24_concurrent_competing_state_transitions() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);

    let stranger = Address::generate(&env);
    let res = escrow.try_accept_assignment(&stranger, &job_id);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
    escrow.accept_assignment(&freelancer, &job_id);
    let res2 = escrow.try_assign_freelancer(&client, &job_id, &stranger);
    assert_eq!(res2, Err(Ok(EscrowError::InvalidState)));
    let res3 = escrow.try_cancel_job(&client, &job_id);
    assert_eq!(res3, Err(Ok(EscrowError::InvalidState)));
}

#[test]
fn test_25_actual_token_balance_assertions() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let start_client = token_client.balance(&client);
    let job_id = escrow.post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[50, 50]),
    );
    assert_eq!(token_client.balance(&client), start_client - 100);
    assert_eq!(token_client.balance(&contract_id), 100);
    assert_eq!(token_client.balance(&freelancer), 0);

    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "u1"));
    escrow.approve_milestone(&client, &job_id, &0);
    assert_eq!(token_client.balance(&freelancer), 50);
    assert_eq!(token_client.balance(&contract_id), 50);

    escrow.submit_milestone(&freelancer, &job_id, &1, &s(&env, "u2"));
    escrow.approve_milestone(&client, &job_id, &1);
    assert_eq!(token_client.balance(&freelancer), 100);
    assert_eq!(token_client.balance(&contract_id), 0);
    assert_eq!(token_client.balance(&client), start_client - 100);
}

#[test]
fn test_self_hire_rejected() {
    let env = setup_env();
    let (_cid, escrow, client, _freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    let res = escrow.try_assign_freelancer(&client, &job_id, &client);
    assert_eq!(res, Err(Ok(EscrowError::SelfHireNotAllowed)));
}

#[test]
fn test_dispute_timeout_resolution() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.raise_dispute(&freelancer, &job_id, &0, &s(&env, "client missing"));

    let early = escrow.try_timeout_resolve(&client, &job_id);
    assert_eq!(early, Err(Ok(EscrowError::TimeoutNotReached)));

    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS + 1,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    escrow.timeout_resolve(&client, &job_id);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Cancelled);
    assert_eq!(job.refunded_amount, 1000);
    assert_eq!(token_client.balance(&client), 10_000);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_real_auth_required_for_post_job() {
    let env = setup_env();
    env.mock_all_auths_allowing_non_root_auth();
    let admin = Address::generate(&env);
    let client = Address::generate(&env);
    let arbiter = Address::generate(&env);
    let contract_id = env.register(EscrowContract, (&admin,));
    let escrow = EscrowContractClient::new(&env, &contract_id);
    let (token_addr, _tc, token_admin) = setup_token(&env, &admin);
    escrow.set_allowed_token(&admin, &token_addr, &true);
    token_admin.mint(&client, &1000);
    escrow.post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[100]),
    );
    let auths = env.auths();
    assert!(!auths.is_empty());
}

#[test]
fn test_arbiter_cannot_be_client() {
    let env = setup_env();
    let (_cid, escrow, client, _freelancer, _arbiter, token_addr, _, _) = setup_contract(&env);
    let res = escrow.try_post_job(
        &client,
        &client,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[100]),
    );
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
}

#[test]
fn test_arbiter_cannot_be_assigned_as_freelancer() {
    let env = setup_env();
    let (_cid, escrow, client, _freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    let res = escrow.try_assign_freelancer(&client, &job_id, &arbiter);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
}

#[test]
fn test_unauthorized_sensitive_functions() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    let stranger = Address::generate(&env);
    let res = escrow.try_set_allowed_token(&stranger, &token_addr, &true);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
    let res = escrow.try_assign_freelancer(&stranger, &job_id, &freelancer);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    let res = escrow.try_cancel_job(&stranger, &job_id);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
    escrow.accept_assignment(&freelancer, &job_id);
    let res = escrow.try_submit_milestone(&stranger, &job_id, &0, &s(&env, "x"));
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "x"));
    let res = escrow.try_approve_milestone(&stranger, &job_id, &0);
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
    let res = escrow.try_raise_dispute(&stranger, &job_id, &0, &s(&env, "r"));
    assert_eq!(res, Err(Ok(EscrowError::Unauthorized)));
}

#[test]
fn test_duplicate_submission_and_repeated_settlement() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "u"));
    let res = escrow.try_submit_milestone(&freelancer, &job_id, &0, &s(&env, "u2"));
    assert_eq!(res, Err(Ok(EscrowError::InvalidState)));
    escrow.approve_milestone(&client, &job_id, &0);
    let res2 = escrow.try_approve_milestone(&client, &job_id, &0);
    assert_eq!(res2, Err(Ok(EscrowError::InvalidState)));
}

#[test]
fn test_invalid_settlement_amounts_and_conservation() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "m1"));
    escrow.approve_milestone(&client, &job_id, &0); // 300 released
    escrow.raise_dispute(&client, &job_id, &1, &s(&env, "issue"));
    let bad = escrow.try_resolve_dispute(&arbiter, &job_id, &100, &100);
    assert_eq!(bad, Err(Ok(EscrowError::InvalidResolution)));
    let bad2 = escrow.try_resolve_dispute(&arbiter, &job_id, &-1, &701);
    assert_eq!(bad2, Err(Ok(EscrowError::InvalidAmount)));
    escrow.resolve_dispute(&arbiter, &job_id, &400, &300);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.total_amount, job.released_amount + job.refunded_amount);
    assert_eq!(job.released_amount, 700);
    assert_eq!(job.refunded_amount, 300);
    assert_eq!(token_client.balance(&freelancer), 700);
    assert_eq!(token_client.balance(&client), 9300);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_partial_milestone_then_timeout_resolution() {
    // Case B after partial completion: preserve released, split only disputed submitted milestone 50/50,
    // refund future unsubmitted milestones to client.
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr); // [300,400,300]
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "m1"));
    escrow.approve_milestone(&client, &job_id, &0); // 300 released
    escrow.submit_milestone(&freelancer, &job_id, &1, &s(&env, "m2")); // submitted, disputed
    escrow.raise_dispute(&client, &job_id, &1, &s(&env, "stall"));
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS + 1,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    escrow.timeout_resolve(&client, &job_id);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Completed);
    assert_eq!(job.released_amount, 500); // 300 + 200
    assert_eq!(job.refunded_amount, 500); // 200 + 300 future
    assert_eq!(job.total_amount, job.released_amount + job.refunded_amount);
    assert_eq!(token_client.balance(&freelancer), 500);
    assert_eq!(token_client.balance(&client), 9500);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_job_id_counter_not_reset_by_storage_reads() {
    let env = setup_env();
    let (_cid, escrow, client, _freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let id1 = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    let id2 = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    assert_eq!((id1, id2), (1, 2));
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_100_000,
        protocol_version: 22,
        sequence_number: 100 + 10_000,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    let _ = escrow.get_job(&id1);
    let id3 = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    assert_eq!(id3, 3);
    assert_eq!(escrow.get_total(), 3);
}

#[test]
fn test_timeout_after_submission_5050_mvp_policy() {
    // Case B: submitted disputed milestone gets 50/50 split; future unsubmitted refunded to client.
    // MVP compromise (explicit), not a fairness guarantee.
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr); // [300,400,300]
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "m1"));
    escrow.approve_milestone(&client, &job_id, &0); // 300 released
    escrow.submit_milestone(&freelancer, &job_id, &1, &s(&env, "m2")); // disputed milestone 400
    escrow.raise_dispute(&client, &job_id, &1, &s(&env, "quality"));

    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS + 1,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    escrow.timeout_resolve(&client, &job_id);
    let job = escrow.get_job(&job_id);
    // 300 already released + 200 (50% of 400) = 500 to freelancer; 200 (50% of 400) + 300 future = 500 to client
    assert_eq!(job.released_amount, 500);
    assert_eq!(job.refunded_amount, 500);
    assert_eq!(job.total_amount, job.released_amount + job.refunded_amount);
    assert_eq!(token_client.balance(&freelancer), 500);
    assert_eq!(token_client.balance(&client), 9500);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_timeout_before_submission_case_a() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr); // 1000
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    // no submission
    escrow.raise_dispute(&client, &job_id, &0, &s(&env, "no delivery"));
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS + 1,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    escrow.timeout_resolve(&freelancer, &job_id); // caller independent
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Cancelled);
    assert_eq!(job.released_amount, 0);
    assert_eq!(job.refunded_amount, 1000);
    assert_eq!(token_client.balance(&client), 10_000);
    assert_eq!(token_client.balance(&freelancer), 0);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_timeout_odd_amount_remainder_to_client() {
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, _) =
        setup_contract(&env);
    let job_id = escrow.post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[3]),
    );
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "work"));
    escrow.raise_dispute(&freelancer, &job_id, &0, &s(&env, "x"));
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS + 1,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    escrow.timeout_resolve(&client, &job_id);
    let job = escrow.get_job(&job_id);
    // 3 split: freelancer 1, client 2 (remainder to client)
    assert_eq!(job.released_amount, 1);
    assert_eq!(job.refunded_amount, 2);
    assert_eq!(token_client.balance(&freelancer), 1);
    assert_eq!(token_client.balance(&client), 9999);
    assert_eq!(token_client.balance(&contract_id), 0);
}

#[test]
fn test_timeout_caller_independent_and_duplicate_rejected() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "work"));
    escrow.raise_dispute(&client, &job_id, &0, &s(&env, "x"));
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS + 1,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    // freelancer triggers (independent)
    escrow.timeout_resolve(&freelancer, &job_id);
    let first = escrow.get_job(&job_id);
    // duplicate settlement rejected
    let dup = escrow.try_timeout_resolve(&client, &job_id);
    assert_eq!(dup, Err(Ok(EscrowError::DisputeNotActive)));
    let second = escrow.get_job(&job_id);
    assert_eq!(first.released_amount, second.released_amount);
    assert_eq!(first.refunded_amount, second.refunded_amount);
}

#[test]
fn test_unauthorized_timeout_and_future_milestone_dispute_rejected() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    let stranger = Address::generate(&env);

    // future milestone dispute rejected
    let res = escrow.try_raise_dispute(&client, &job_id, &1, &s(&env, "future"));
    assert_eq!(res, Err(Ok(EscrowError::InvalidMilestoneIndex)));

    escrow.raise_dispute(&client, &job_id, &0, &s(&env, "now"));
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS + 1,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    let unauth = escrow.try_timeout_resolve(&stranger, &job_id);
    assert_eq!(unauth, Err(Ok(EscrowError::Unauthorized)));
}

#[test]
fn test_exact_timeout_boundary_is_allowed() {
    let env = setup_env();
    let (_cid, escrow, client, freelancer, arbiter, token_addr, _, _) = setup_contract(&env);
    let job_id = post_default_job(&env, &escrow, &client, &arbiter, &token_addr);
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.raise_dispute(&client, &job_id, &0, &s(&env, "x"));
    // exact boundary: now == raised_at + timeout
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    escrow.timeout_resolve(&client, &job_id); // should succeed at boundary
    let job = escrow.get_job(&job_id);
    assert_eq!(job.status, JobStatus::Cancelled);
}

#[test]
fn test_released_funds_preserved_across_timeout_policy() {
    // Example from spec: 100 total, 30 released, 40 submitted disputed, 30 pending.
    let env = setup_env();
    let (contract_id, escrow, client, freelancer, arbiter, token_addr, token_client, token_admin) =
        setup_contract(&env);
    token_admin.mint(&client, &1000);
    let job_id = escrow.post_job(
        &client,
        &arbiter,
        &token_addr,
        &s(&env, "t"),
        &s(&env, "d"),
        &milestones(&env, &[30, 40, 30]),
    );
    escrow.assign_freelancer(&client, &job_id, &freelancer);
    escrow.accept_assignment(&freelancer, &job_id);
    escrow.submit_milestone(&freelancer, &job_id, &0, &s(&env, "m1"));
    escrow.approve_milestone(&client, &job_id, &0); // 30 released
    escrow.submit_milestone(&freelancer, &job_id, &1, &s(&env, "m2")); // 40 disputed
    escrow.raise_dispute(&client, &job_id, &1, &s(&env, "quality"));
    env.ledger().set(LedgerInfo {
        timestamp: 1_700_000_000 + DISPUTE_TIMEOUT_SECS + 1,
        protocol_version: 22,
        sequence_number: 200,
        network_id: Default::default(),
        base_reserve: 10,
        min_temp_entry_ttl: 1,
        min_persistent_entry_ttl: 1,
        max_entry_ttl: 6_312_000,
    });
    escrow.timeout_resolve(&client, &job_id);
    let job = escrow.get_job(&job_id);
    assert_eq!(job.released_amount, 50); // 30 + 20
    assert_eq!(job.refunded_amount, 50); // 20 + 30 future
    assert_eq!(token_client.balance(&freelancer), 50);
    assert_eq!(token_client.balance(&client), 10_950);
    assert_eq!(token_client.balance(&contract_id), 0);
}
