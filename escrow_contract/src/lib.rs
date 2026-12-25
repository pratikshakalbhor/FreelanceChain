#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, Env, String,
    Symbol, Vec,
};

mod test;

const ADMIN: Symbol = symbol_short!("ADMIN");
const JOB_COUNT: Symbol = symbol_short!("JCOUNT");
const DISPUTE_TIMEOUT_SECS: u64 = 7 * 24 * 60 * 60; // 7 days
const MAX_MILESTONES: u32 = 10;
const MAX_REASON_LEN: u32 = 256;
const MAX_URL_LEN: u32 = 512;
const MAX_TITLE_LEN: u32 = 120;
const MAX_DESC_LEN: u32 = 1024;

// Storage TTL (ledgers). ~1 day = 17280 ledgers (5s/ledger).
const LEDGERS_PER_DAY: u32 = 17_280;
const JOB_TTL_BUMP: u32 = 30 * LEDGERS_PER_DAY;
const JOB_TTL_THRESHOLD: u32 = 7 * LEDGERS_PER_DAY;
const INSTANCE_TTL_BUMP: u32 = 60 * LEDGERS_PER_DAY;
const INSTANCE_TTL_THRESHOLD: u32 = 14 * LEDGERS_PER_DAY;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum EscrowError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    InvalidAmount = 4,
    InvalidMilestones = 5,
    InvalidToken = 6,
    JobNotFound = 7,
    InvalidState = 8,
    InvalidMilestoneIndex = 9,
    MilestoneAlreadyReleased = 10,
    MilestoneNotSubmitted = 11,
    AlreadyAssigned = 12,
    SelfHireNotAllowed = 13,
    DisputeActive = 14,
    DisputeNotActive = 15,
    InvalidResolution = 16,
    TimeoutNotReached = 17,
    NothingToRefund = 18,
    InputTooLong = 19,
    Overflow = 20,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum JobStatus {
    Open,
    Assigned,
    InProgress,
    Submitted,
    Completed,
    Cancelled,
    Disputed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Milestone {
    pub amount: i128,
    pub submitted: bool,
    pub released: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Job {
    pub id: u32,
    pub client: Address,
    pub freelancer: Address,
    pub arbiter: Address,
    pub token: Address,
    pub title: String,
    pub description: String,
    pub total_amount: i128,
    pub released_amount: i128,
    pub refunded_amount: i128,
    pub status: JobStatus,
    pub milestones: Vec<Milestone>,
    pub current_milestone: u32,
    pub work_url: String,
    pub created_at: u64,
    pub dispute_reason: String,
    pub disputed_milestone: u32,
    pub dispute_raised_at: u64,
    pub previous_status: JobStatus,
}

#[contract]
pub struct EscrowContract;

#[contractimpl]
impl EscrowContract {
    /// Constructor runs once at deploy time. The admin must authorize deployment-time initialization.
    pub fn __constructor(env: Env, admin: Address) {
        admin.require_auth();
        env.storage().instance().set(&ADMIN, &admin);
        bump_instance(&env);
    }

    pub fn set_allowed_token(
        env: Env,
        admin: Address,
        token: Address,
        allowed: bool,
    ) -> Result<(), EscrowError> {
        admin.require_auth();
        require_admin(&env, &admin)?;
        let key = (symbol_short!("TOKEN"), token.clone());
        env.storage().instance().set(&key, &allowed);
        bump_instance(&env);
        env.events()
            .publish((symbol_short!("TOKENCFG"), token), allowed);
        Ok(())
    }

    pub fn is_token_allowed(env: Env, token: Address) -> bool {
        env.storage()
            .instance()
            .get(&(symbol_short!("TOKEN"), token))
            .unwrap_or(false)
    }

    /// Creates a job and deposits the full escrow amount from client into the contract.
    /// `milestone_amounts` are stroop amounts; their sum must equal `total_amount`.
    pub fn post_job(
        env: Env,
        client: Address,
        arbiter: Address,
        token: Address,
        title: String,
        description: String,
        milestone_amounts: Vec<i128>,
    ) -> Result<u32, EscrowError> {
        client.require_auth();
        require_initialized(&env)?;
        bump_instance(&env);

        if title.len() > MAX_TITLE_LEN || description.len() > MAX_DESC_LEN {
            return Err(EscrowError::InputTooLong);
        }
        if !Self::is_token_allowed(env.clone(), token.clone()) {
            return Err(EscrowError::InvalidToken);
        }
        if client == arbiter {
            // arbiter must be independent to avoid unilateral resolution conflicts
            return Err(EscrowError::Unauthorized);
        }
        let (total, milestones) = validate_milestones(&milestone_amounts)?;

        // Transfer full escrow to contract.
        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&client, &env.current_contract_address(), &total);

        let count: u32 = env.storage().instance().get(&JOB_COUNT).unwrap_or(0);
        let job_id = count.checked_add(1).ok_or(EscrowError::Overflow)?;

        let job = Job {
            id: job_id,
            client: client.clone(),
            freelancer: client.clone(), // placeholder until assignment
            arbiter,
            token: token.clone(),
            title,
            description,
            total_amount: total,
            released_amount: 0,
            refunded_amount: 0,
            status: JobStatus::Open,
            milestones,
            current_milestone: 0,
            work_url: String::from_str(&env, ""),
            created_at: env.ledger().timestamp(),
            dispute_reason: String::from_str(&env, ""),
            disputed_milestone: 0,
            dispute_raised_at: 0,
            previous_status: JobStatus::Open,
        };

        let key = job_key(job_id);
        env.storage().persistent().set(&key, &job);
        bump_job_ttl(&env, &key);
        env.storage().instance().set(&JOB_COUNT, &job_id);

        env.events().publish(
            (symbol_short!("POSTED"), client.clone()),
            (job_id, total, token),
        );
        Ok(job_id)
    }

    /// Client selects a freelancer for an open job. Freelancer must accept next.
    pub fn assign_freelancer(
        env: Env,
        client: Address,
        job_id: u32,
        freelancer: Address,
    ) -> Result<(), EscrowError> {
        client.require_auth();
        bump_instance(&env);
        let mut job = read_job(&env, job_id)?;
        if job.client != client {
            return Err(EscrowError::Unauthorized);
        }
        if job.status != JobStatus::Open {
            return Err(EscrowError::InvalidState);
        }
        if freelancer == job.client {
            return Err(EscrowError::SelfHireNotAllowed);
        }
        if freelancer == job.arbiter {
            return Err(EscrowError::Unauthorized);
        }
        job.freelancer = freelancer.clone();
        job.status = JobStatus::Assigned;
        save_job(&env, &job);
        env.events()
            .publish((symbol_short!("ASSIGNED"), client), (job_id, freelancer));
        Ok(())
    }

    /// Assigned freelancer explicitly accepts the job.
    pub fn accept_assignment(
        env: Env,
        freelancer: Address,
        job_id: u32,
    ) -> Result<(), EscrowError> {
        freelancer.require_auth();
        bump_instance(&env);
        let mut job = read_job(&env, job_id)?;
        if job.status != JobStatus::Assigned {
            return Err(EscrowError::InvalidState);
        }
        if job.freelancer != freelancer {
            return Err(EscrowError::Unauthorized);
        }
        job.status = JobStatus::InProgress;
        save_job(&env, &job);
        env.events()
            .publish((symbol_short!("ACCEPTED"), freelancer), job_id);
        Ok(())
    }

    /// Freelancer submits current milestone work.
    pub fn submit_milestone(
        env: Env,
        freelancer: Address,
        job_id: u32,
        milestone_index: u32,
        work_url: String,
    ) -> Result<(), EscrowError> {
        freelancer.require_auth();
        bump_instance(&env);
        if work_url.len() > MAX_URL_LEN {
            return Err(EscrowError::InputTooLong);
        }
        let mut job = read_job(&env, job_id)?;
        if job.freelancer != freelancer {
            return Err(EscrowError::Unauthorized);
        }
        if job.status != JobStatus::InProgress {
            return Err(EscrowError::InvalidState);
        }
        if milestone_index != job.current_milestone {
            return Err(EscrowError::InvalidMilestoneIndex);
        }
        let mut ms = milestone_at(&job, milestone_index)?;
        if ms.released || ms.submitted {
            return Err(EscrowError::InvalidState);
        }
        ms.submitted = true;
        job.milestones.set(milestone_index, ms);
        job.work_url = work_url;
        job.status = JobStatus::Submitted;
        save_job(&env, &job);
        env.events().publish(
            (symbol_short!("SUBMIT"), freelancer),
            (job_id, milestone_index),
        );
        Ok(())
    }

    /// Client approves current submitted milestone and releases its amount.
    pub fn approve_milestone(
        env: Env,
        client: Address,
        job_id: u32,
        milestone_index: u32,
    ) -> Result<(), EscrowError> {
        client.require_auth();
        bump_instance(&env);
        let mut job = read_job(&env, job_id)?;
        if job.client != client {
            return Err(EscrowError::Unauthorized);
        }
        if job.status != JobStatus::Submitted {
            return Err(EscrowError::InvalidState);
        }
        if milestone_index != job.current_milestone {
            return Err(EscrowError::InvalidMilestoneIndex);
        }
        let mut ms = milestone_at(&job, milestone_index)?;
        if !ms.submitted {
            return Err(EscrowError::MilestoneNotSubmitted);
        }
        if ms.released {
            return Err(EscrowError::MilestoneAlreadyReleased);
        }

        let amount = ms.amount;
        let new_released = job
            .released_amount
            .checked_add(amount)
            .ok_or(EscrowError::Overflow)?;
        if new_released
            .checked_add(job.refunded_amount)
            .ok_or(EscrowError::Overflow)?
            > job.total_amount
        {
            return Err(EscrowError::InvalidAmount);
        }

        ms.released = true;
        job.milestones.set(milestone_index, ms);
        job.released_amount = new_released;
        job.current_milestone = milestone_index
            .checked_add(1)
            .ok_or(EscrowError::Overflow)?;

        let all_done = job.current_milestone == job.milestones.len();
        job.status = if all_done {
            JobStatus::Completed
        } else {
            JobStatus::InProgress
        };
        save_job(&env, &job);

        let token_client = token::Client::new(&env, &job.token);
        token_client.transfer(&env.current_contract_address(), &job.freelancer, &amount);

        env.events().publish(
            (symbol_short!("RELEASED"), client),
            (job_id, milestone_index, amount),
        );
        Ok(())
    }

    /// Client cancels an Open or Assigned job (before freelancer acceptance). Full refund.
    pub fn cancel_job(env: Env, client: Address, job_id: u32) -> Result<(), EscrowError> {
        client.require_auth();
        bump_instance(&env);
        let mut job = read_job(&env, job_id)?;
        if job.client != client {
            return Err(EscrowError::Unauthorized);
        }
        if job.status != JobStatus::Open && job.status != JobStatus::Assigned {
            return Err(EscrowError::InvalidState);
        }
        let refund = remaining_locked(&job)?;
        if refund <= 0 {
            return Err(EscrowError::NothingToRefund);
        }
        job.refunded_amount = job
            .refunded_amount
            .checked_add(refund)
            .ok_or(EscrowError::Overflow)?;
        job.status = JobStatus::Cancelled;
        save_job(&env, &job);

        let token_client = token::Client::new(&env, &job.token);
        token_client.transfer(&env.current_contract_address(), &job.client, &refund);

        env.events()
            .publish((symbol_short!("CANCEL"), client), (job_id, refund));
        Ok(())
    }

    /// Mutually authorized cancellation. Refunds remaining locked funds to client.
    /// Can be used after work starts when both parties agree.
    pub fn mutual_cancel(
        env: Env,
        client: Address,
        freelancer: Address,
        job_id: u32,
    ) -> Result<(), EscrowError> {
        client.require_auth();
        freelancer.require_auth();
        bump_instance(&env);
        let mut job = read_job(&env, job_id)?;
        if job.client != client || job.freelancer != freelancer {
            return Err(EscrowError::Unauthorized);
        }
        if matches!(job.status, JobStatus::Completed | JobStatus::Cancelled) {
            return Err(EscrowError::InvalidState);
        }
        if job.status == JobStatus::Disputed {
            return Err(EscrowError::DisputeActive);
        }
        let refund = remaining_locked(&job)?;
        job.refunded_amount = job
            .refunded_amount
            .checked_add(refund)
            .ok_or(EscrowError::Overflow)?;
        job.status = JobStatus::Cancelled;
        save_job(&env, &job);

        if refund > 0 {
            let token_client = token::Client::new(&env, &job.token);
            token_client.transfer(&env.current_contract_address(), &job.client, &refund);
        }

        env.events()
            .publish((symbol_short!("MCANCEL"), client), (job_id, refund));
        Ok(())
    }

    /// Raise a dispute (client or assigned freelancer). Freezes normal release/refund.
    /// Only the current active milestone may be disputed.
    pub fn raise_dispute(
        env: Env,
        caller: Address,
        job_id: u32,
        milestone_index: u32,
        reason: String,
    ) -> Result<(), EscrowError> {
        caller.require_auth();
        bump_instance(&env);
        if reason.len() > MAX_REASON_LEN {
            return Err(EscrowError::InputTooLong);
        }
        let mut job = read_job(&env, job_id)?;
        if caller != job.client && caller != job.freelancer {
            return Err(EscrowError::Unauthorized);
        }
        if job.client == job.freelancer {
            // No assigned freelancer yet.
            return Err(EscrowError::InvalidState);
        }
        if !matches!(
            job.status,
            JobStatus::Assigned | JobStatus::InProgress | JobStatus::Submitted
        ) {
            return Err(EscrowError::InvalidState);
        }
        if milestone_index != job.current_milestone {
            return Err(EscrowError::InvalidMilestoneIndex);
        }
        let ms = milestone_at(&job, milestone_index)?;
        if ms.released {
            return Err(EscrowError::MilestoneAlreadyReleased);
        }
        job.previous_status = job.status.clone();
        job.status = JobStatus::Disputed;
        job.disputed_milestone = milestone_index;
        job.dispute_reason = reason;
        job.dispute_raised_at = env.ledger().timestamp();
        save_job(&env, &job);
        env.events().publish(
            (symbol_short!("DISPUTED"), caller),
            (job_id, milestone_index),
        );
        Ok(())
    }

    /// Arbiter resolves dispute by splitting remaining locked funds.
    /// `freelancer_amount + client_amount` must equal remaining locked amount.
    pub fn resolve_dispute(
        env: Env,
        arbiter: Address,
        job_id: u32,
        freelancer_amount: i128,
        client_amount: i128,
    ) -> Result<(), EscrowError> {
        arbiter.require_auth();
        bump_instance(&env);
        let mut job = read_job(&env, job_id)?;
        if job.arbiter != arbiter {
            return Err(EscrowError::Unauthorized);
        }
        if job.status != JobStatus::Disputed {
            return Err(EscrowError::DisputeNotActive);
        }
        if freelancer_amount < 0 || client_amount < 0 {
            return Err(EscrowError::InvalidAmount);
        }
        let remaining = remaining_locked(&job)?;
        let sum = freelancer_amount
            .checked_add(client_amount)
            .ok_or(EscrowError::Overflow)?;
        if sum != remaining {
            return Err(EscrowError::InvalidResolution);
        }

        job.released_amount = job
            .released_amount
            .checked_add(freelancer_amount)
            .ok_or(EscrowError::Overflow)?;
        job.refunded_amount = job
            .refunded_amount
            .checked_add(client_amount)
            .ok_or(EscrowError::Overflow)?;
        job.status = if remaining_locked(&job)? == 0
            && job.released_amount + job.refunded_amount == job.total_amount
        {
            // If freelancer got anything and work considered resolved, mark completed when fully paid out/refunded.
            if job.released_amount == job.total_amount || client_amount == 0 {
                JobStatus::Completed
            } else if freelancer_amount == 0 {
                JobStatus::Cancelled
            } else {
                JobStatus::Completed
            }
        } else {
            JobStatus::Completed
        };
        // Simpler final status: fully settled.
        job.status = if freelancer_amount == 0 {
            JobStatus::Cancelled
        } else {
            JobStatus::Completed
        };
        save_job(&env, &job);

        let token_client = token::Client::new(&env, &job.token);
        if freelancer_amount > 0 {
            token_client.transfer(
                &env.current_contract_address(),
                &job.freelancer,
                &freelancer_amount,
            );
        }
        if client_amount > 0 {
            token_client.transfer(&env.current_contract_address(), &job.client, &client_amount);
        }
        env.events().publish(
            (symbol_short!("RESOLVED"), arbiter),
            (job_id, freelancer_amount, client_amount),
        );
        Ok(())
    }

    /// Timeout path after dispute window elapses (deterministic: allowed when now >= raised_at + 7 days).
    /// Settlement is independent of caller (client or freelancer).
    ///
    /// MVP policy (explicit compromise, not a fairness guarantee):
    /// - Case A (current disputed milestone NOT submitted): refund remaining locked to client.
    /// - Case B (current disputed milestone submitted): split ONLY disputed milestone 50/50
    ///   (remainder smallest unit to client), refund all future unsubmitted milestones to client,
    ///   preserve previously released payments.
    pub fn timeout_resolve(env: Env, caller: Address, job_id: u32) -> Result<(), EscrowError> {
        caller.require_auth();
        bump_instance(&env);
        let mut job = read_job(&env, job_id)?;
        if caller != job.client && caller != job.freelancer {
            return Err(EscrowError::Unauthorized);
        }
        if job.status != JobStatus::Disputed {
            return Err(EscrowError::DisputeNotActive);
        }
        let now = env.ledger().timestamp();
        let deadline = job
            .dispute_raised_at
            .checked_add(DISPUTE_TIMEOUT_SECS)
            .ok_or(EscrowError::Overflow)?;
        if now < deadline {
            return Err(EscrowError::TimeoutNotReached);
        }

        let remaining = remaining_locked(&job)?;
        let disputed_index = job.disputed_milestone;
        let disputed_ms = milestone_at(&job, disputed_index)?;
        if disputed_ms.released {
            return Err(EscrowError::InvalidState);
        }
        if disputed_index != job.current_milestone {
            return Err(EscrowError::InvalidState);
        }

        let (freelancer_amount, client_amount) = if disputed_ms.submitted {
            // Case B: split only disputed milestone 50/50; remainder to client.
            let disputed_amount = disputed_ms.amount;
            let freelancer_share = disputed_amount
                .checked_div(2)
                .ok_or(EscrowError::Overflow)?;
            let disputed_client_share = disputed_amount
                .checked_sub(freelancer_share)
                .ok_or(EscrowError::Overflow)?;

            let mut future_sum: i128 = 0;
            let mut i = disputed_index.checked_add(1).ok_or(EscrowError::Overflow)?;
            while i < job.milestones.len() {
                let ms = milestone_at(&job, i)?;
                if ms.released || ms.submitted {
                    return Err(EscrowError::InvalidState);
                }
                future_sum = future_sum
                    .checked_add(ms.amount)
                    .ok_or(EscrowError::Overflow)?;
                i += 1;
            }

            let client_total = disputed_client_share
                .checked_add(future_sum)
                .ok_or(EscrowError::Overflow)?;
            (freelancer_share, client_total)
        } else {
            // Case A: no submission for current disputed milestone -> refund remaining locked to client.
            (0, remaining)
        };

        let sum = freelancer_amount
            .checked_add(client_amount)
            .ok_or(EscrowError::Overflow)?;
        if sum != remaining {
            return Err(EscrowError::InvalidResolution);
        }
        if freelancer_amount < 0 || client_amount < 0 {
            return Err(EscrowError::InvalidAmount);
        }

        job.released_amount = job
            .released_amount
            .checked_add(freelancer_amount)
            .ok_or(EscrowError::Overflow)?;
        job.refunded_amount = job
            .refunded_amount
            .checked_add(client_amount)
            .ok_or(EscrowError::Overflow)?;
        if job
            .released_amount
            .checked_add(job.refunded_amount)
            .ok_or(EscrowError::Overflow)?
            != job.total_amount
        {
            return Err(EscrowError::InvalidResolution);
        }
        job.status = if freelancer_amount == 0 {
            JobStatus::Cancelled
        } else {
            JobStatus::Completed
        };
        save_job(&env, &job);

        let token_client = token::Client::new(&env, &job.token);
        if freelancer_amount > 0 {
            token_client.transfer(
                &env.current_contract_address(),
                &job.freelancer,
                &freelancer_amount,
            );
        }
        if client_amount > 0 {
            token_client.transfer(&env.current_contract_address(), &job.client, &client_amount);
        }
        env.events().publish(
            (symbol_short!("TMOUTRES"), caller),
            (job_id, freelancer_amount, client_amount),
        );
        Ok(())
    }

    pub fn get_job(env: Env, job_id: u32) -> Result<Job, EscrowError> {
        bump_instance(&env);
        read_job(&env, job_id)
    }

    pub fn get_total(env: Env) -> u32 {
        bump_instance(&env);
        env.storage().instance().get(&JOB_COUNT).unwrap_or(0)
    }
}

fn require_initialized(env: &Env) -> Result<(), EscrowError> {
    if !env.storage().instance().has(&ADMIN) {
        return Err(EscrowError::NotInitialized);
    }
    Ok(())
}

fn require_admin(env: &Env, caller: &Address) -> Result<(), EscrowError> {
    let admin: Address = env
        .storage()
        .instance()
        .get(&ADMIN)
        .ok_or(EscrowError::NotInitialized)?;
    if admin != *caller {
        return Err(EscrowError::Unauthorized);
    }
    Ok(())
}

fn validate_milestones(amounts: &Vec<i128>) -> Result<(i128, Vec<Milestone>), EscrowError> {
    if amounts.is_empty() || amounts.len() > MAX_MILESTONES {
        return Err(EscrowError::InvalidMilestones);
    }
    let mut total: i128 = 0;
    let mut milestones: Vec<Milestone> = Vec::new(amounts.env());
    let mut i = 0;
    while i < amounts.len() {
        let amount = amounts.get(i).unwrap();
        if amount <= 0 {
            return Err(EscrowError::InvalidAmount);
        }
        total = total.checked_add(amount).ok_or(EscrowError::Overflow)?;
        milestones.push_back(Milestone {
            amount,
            submitted: false,
            released: false,
        });
        i += 1;
    }
    if total <= 0 {
        return Err(EscrowError::InvalidAmount);
    }
    Ok((total, milestones))
}

fn job_key(job_id: u32) -> (Symbol, u32) {
    (symbol_short!("JOB"), job_id)
}

fn read_job(env: &Env, job_id: u32) -> Result<Job, EscrowError> {
    let key = job_key(job_id);
    let job: Job = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(EscrowError::JobNotFound)?;
    bump_job_ttl(env, &key);
    Ok(job)
}

fn save_job(env: &Env, job: &Job) {
    let key = job_key(job.id);
    env.storage().persistent().set(&key, job);
    bump_job_ttl(env, &key);
}

fn milestone_at(job: &Job, index: u32) -> Result<Milestone, EscrowError> {
    job.milestones
        .get(index)
        .ok_or(EscrowError::InvalidMilestoneIndex)
}

fn remaining_locked(job: &Job) -> Result<i128, EscrowError> {
    let spent = job
        .released_amount
        .checked_add(job.refunded_amount)
        .ok_or(EscrowError::Overflow)?;
    job.total_amount
        .checked_sub(spent)
        .ok_or(EscrowError::Overflow)
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
}

fn bump_job_ttl(env: &Env, key: &(Symbol, u32)) {
    env.storage()
        .persistent()
        .extend_ttl(key, JOB_TTL_THRESHOLD, JOB_TTL_BUMP);
}
