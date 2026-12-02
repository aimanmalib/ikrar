// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// QoreChain post-quantum precompiles (published interface; active on the qorechain-diana testnet).
interface IQorePqc {
    /// ML-DSA-87 (FIPS 204) verification: 2592-byte public key, 4627-byte signature.
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool valid);

    /// The post-quantum key an account registered on chain.
    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}

/// @title Ikrar
/// @notice Milestone escrow for a rooftop solar installation. The homeowner deposits QOR for one job. Each milestone is
/// released by an ML-DSA-87 signature that this contract checks with the pqcVerify precompile, against the key the
/// signer registered on chain (read from pqcKeyStatus: registered, ML-DSA-87, proof of possession):
///   M1 installed     signed by the installer   -> m1Bps of the deposit to the installer
///   M2 commissioned  signed by the homeowner   -> m2Bps of the deposit to the installer
///   M3 production    a meter reading signed by the meter; once the cumulative Wh reaches the target, on or before
///                    the deadline, the rest goes to the installer
/// After the deadline, a job that has not reached M3 can be closed by anyone, and the rest goes back to the homeowner.
/// Every signed message binds a domain tag, the chain, this contract, the job, the action, the signer and the job's
/// nonce, which moves on every signed step, so a signature works once.
/// @dev No owner, no pause, no upgrade. Anyone may submit a signed step: what counts is the signature, not the sender.
contract Ikrar {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    /// `algorithmId` of ML-DSA-87 in the key registry.
    uint8 internal constant ML_DSA_87 = 1;
    uint256 internal constant PUBKEY_LENGTH = 2592;
    uint256 internal constant SIGNATURE_LENGTH = 4627;
    /// Smallest valid ABI encoding of (bool, uint8, bytes, bool): four head words plus the length word of `bytes`.
    uint256 internal constant KEY_STATUS_MIN_LENGTH = 160;
    /// Where `pubkey` starts in the four-value answer. The older three-value answer puts it at 96.
    uint256 internal constant KEY_STATUS_PUBKEY_OFFSET = 128;
    uint256 internal constant BPS = 10_000;

    /// Domain tag at the start of every signed message.
    string public constant DOMAIN = "Ikrar:milestone:v1";

    enum Stage {
        None,
        Funded,
        Installed,
        Commissioned,
        Released,
        Refunded
    }

    enum Action {
        None,
        Install,
        Commission,
        Production
    }

    struct Job {
        address homeowner;
        address installer;
        address meter;
        uint128 deposit;
        uint128 paid; // to the installer so far
        uint128 refunded; // to the homeowner
        uint64 deadline; // unix seconds; production must be read on or before it
        uint64 targetWh; // cumulative Wh that releases M3
        uint64 lastWh; // last accepted cumulative reading
        uint64 lastReadAt; // time of the last accepted reading
        uint16 m1Bps;
        uint16 m2Bps;
        uint32 nonce; // moves on every signed step
        Stage stage;
    }

    /// Number of jobs so far. Job ids run from 0 to jobCount - 1.
    uint256 public jobCount;
    /// QOR the contract owes across all open jobs. Its balance never falls below this.
    uint256 public totalHeld;

    mapping(uint256 id => Job) private _jobs;
    uint256 private _lock = 1;

    event JobCreated(
        uint256 indexed id,
        address indexed homeowner,
        address indexed installer,
        address meter,
        uint256 deposit,
        uint64 targetWh,
        uint64 deadline,
        uint16 m1Bps,
        uint16 m2Bps
    );
    event Installed(uint256 indexed id, uint256 paid, uint32 nonce);
    event Commissioned(uint256 indexed id, uint256 paid, uint32 nonce);
    event Reading(uint256 indexed id, uint64 cumulativeWh, uint64 readAt, uint32 nonce);
    event Released(uint256 indexed id, uint256 paid);
    event Refunded(uint256 indexed id, uint256 amount);

    error ZeroDeposit();
    error DepositTooLarge();
    error BadParty();
    error BadShares();
    error BadTarget();
    error BadDeadline();
    error NotQuantumReady(address account);
    error UnknownJob(uint256 id);
    error WrongStage(uint256 id, Stage stage);
    error PastDeadline(uint256 id);
    error NotPastDeadline(uint256 id);
    error BadReading();
    error BadSignatureLength(uint256 length);
    error BadSignature(address signer);
    error PqcUnavailable();
    error TransferFailed();
    error Reentrant();

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrant();
        _lock = 2;
        _;
        _lock = 1;
    }

    /// @notice Open a job and deposit its full price. The homeowner (sender), the installer and the meter must each
    /// hold a registered ML-DSA-87 key with a proof of possession, so every later step can be signed post-quantum.
    function createJob(address installer, address meter, uint64 targetWh, uint64 deadline, uint16 m1Bps, uint16 m2Bps)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        if (msg.value == 0) revert ZeroDeposit();
        if (msg.value > type(uint128).max) revert DepositTooLarge();
        if (
            installer == address(0) || meter == address(0) || installer == msg.sender || meter == msg.sender
                || installer == meter
        ) revert BadParty();
        if (uint256(m1Bps) + uint256(m2Bps) >= BPS) revert BadShares();
        if (targetWh == 0) revert BadTarget();
        // Deadlines are days apart; a validator moving the clock by seconds changes nothing that matters.
        // forge-lint: disable-next-line(block-timestamp)
        if (deadline <= block.timestamp) revert BadDeadline();
        _requireReady(msg.sender);
        _requireReady(installer);
        _requireReady(meter);

        id = jobCount++;
        _jobs[id] = Job({
            homeowner: msg.sender,
            installer: installer,
            meter: meter,
            // casting to uint128 is safe: msg.value was checked against type(uint128).max above
            // forge-lint: disable-next-line(unsafe-typecast)
            deposit: uint128(msg.value),
            paid: 0,
            refunded: 0,
            deadline: deadline,
            targetWh: targetWh,
            lastWh: 0,
            lastReadAt: 0,
            m1Bps: m1Bps,
            m2Bps: m2Bps,
            nonce: 0,
            stage: Stage.Funded
        });
        totalHeld += msg.value;
        emit JobCreated(id, msg.sender, installer, meter, msg.value, targetWh, deadline, m1Bps, m2Bps);
    }

    /// @notice M1: the installer signs that the panels are installed. Pays m1Bps of the deposit to the installer.
    function confirmInstalled(uint256 id, bytes calldata signature) external nonReentrant {
        Job storage job = _open(id, Stage.Funded);
        uint32 n = job.nonce;
        _verify(job.installer, signature, milestoneMessage(id, Action.Install, 0, 0));
        uint256 amount = uint256(job.deposit) * job.m1Bps / BPS;
        job.nonce = n + 1;
        job.stage = Stage.Installed;
        emit Installed(id, amount, n);
        _pay(job, job.installer, amount);
    }

    /// @notice M2: the homeowner signs that the system is commissioned. Pays m2Bps of the deposit to the installer.
    function confirmCommissioned(uint256 id, bytes calldata signature) external nonReentrant {
        Job storage job = _open(id, Stage.Installed);
        uint32 n = job.nonce;
        _verify(job.homeowner, signature, milestoneMessage(id, Action.Commission, 0, 0));
        uint256 amount = uint256(job.deposit) * job.m2Bps / BPS;
        job.nonce = n + 1;
        job.stage = Stage.Commissioned;
        emit Commissioned(id, amount, n);
        _pay(job, job.installer, amount);
    }

    /// @notice M3: a meter reading of cumulative Wh, signed by the meter. Readings must grow and be taken on or
    /// before the deadline. The reading that reaches the target releases the rest of the deposit to the installer.
    function reportProduction(uint256 id, uint64 cumulativeWh, uint64 readAt, bytes calldata signature)
        external
        nonReentrant
    {
        Job storage job = _open(id, Stage.Commissioned);
        // Deadlines are days apart; a validator moving the clock by seconds changes nothing that matters.
        // forge-lint: disable-next-line(block-timestamp)
        if (readAt > block.timestamp || readAt < job.lastReadAt || cumulativeWh <= job.lastWh) revert BadReading();
        uint32 n = job.nonce;
        _verify(job.meter, signature, milestoneMessage(id, Action.Production, cumulativeWh, readAt));
        job.nonce = n + 1;
        job.lastWh = cumulativeWh;
        job.lastReadAt = readAt;
        emit Reading(id, cumulativeWh, readAt, n);
        if (cumulativeWh >= job.targetWh) {
            uint256 rest = _remaining(job);
            job.stage = Stage.Released;
            emit Released(id, rest);
            _pay(job, job.installer, rest);
        }
    }

    /// @notice After the deadline, a job that did not reach M3 returns what is left to the homeowner. Anyone may call.
    function refund(uint256 id) external nonReentrant {
        Job storage job = _job(id);
        Stage s = job.stage;
        if (s != Stage.Funded && s != Stage.Installed && s != Stage.Commissioned) revert WrongStage(id, s);
        // Deadlines are days apart; a validator moving the clock by seconds changes nothing that matters.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp <= job.deadline) revert NotPastDeadline(id);
        uint256 rest = _remaining(job);
        job.stage = Stage.Refunded;
        // casting to uint128 is safe: rest is at most the deposit, a uint128
        // forge-lint: disable-next-line(unsafe-typecast)
        job.refunded = uint128(rest);
        totalHeld -= rest;
        emit Refunded(id, rest);
        _send(job.homeowner, rest);
    }

    /// @notice The bytes the signer of `action` on job `id` signs now: the domain tag, the chain, this contract, the
    /// job, the action, the signer, the job's current nonce, then the reading (zero for M1 and M2).
    function milestoneMessage(uint256 id, Action action, uint64 cumulativeWh, uint64 readAt)
        public
        view
        returns (bytes memory)
    {
        Job storage job = _job(id);
        address signer = action == Action.Install
            ? job.installer
            : action == Action.Commission ? job.homeowner : action == Action.Production ? job.meter : address(0);
        return abi.encodePacked(
            DOMAIN, block.chainid, address(this), id, uint8(action), signer, job.nonce, cumulativeWh, readAt
        );
    }

    /// @notice True when `account` has a registered ML-DSA-87 key of the right length with a verified proof of
    /// possession. An empty or short answer (inactive precompile) or the older three-value answer counts as not ready.
    function isQuantumReady(address account) public view returns (bool ready) {
        (ready,) = _keyStatus(account);
    }

    /// @notice One job by id.
    function jobOf(uint256 id) external view returns (Job memory) {
        return _job(id);
    }

    function _job(uint256 id) private view returns (Job storage job) {
        if (id >= jobCount) revert UnknownJob(id);
        job = _jobs[id];
    }

    /// The job, which must be at `stage` and not past its deadline.
    function _open(uint256 id, Stage stage) private view returns (Job storage job) {
        job = _job(id);
        if (job.stage != stage) revert WrongStage(id, job.stage);
        // Deadlines are days apart; a validator moving the clock by seconds changes nothing that matters.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > job.deadline) revert PastDeadline(id);
    }

    function _remaining(Job storage job) private view returns (uint256) {
        return uint256(job.deposit) - job.paid - job.refunded;
    }

    function _pay(Job storage job, address to, uint256 amount) private {
        // casting to uint128 is safe: amount is at most what is left of the deposit, a uint128
        // forge-lint: disable-next-line(unsafe-typecast)
        job.paid += uint128(amount);
        totalHeld -= amount;
        _send(to, amount);
    }

    function _send(address to, uint256 amount) private {
        if (amount == 0) return;
        // `to` is a party fixed when the job was created (installer or homeowner), every caller is nonReentrant,
        // and the job's state is written before this call.
        // forge-lint: disable-next-line(arbitrary-send-eth, reentrancy-eth)
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _verify(address signer, bytes calldata signature, bytes memory message) private view {
        if (signature.length != SIGNATURE_LENGTH) revert BadSignatureLength(signature.length);
        (bool ready, bytes memory pubkey) = _keyStatus(signer);
        if (!ready) revert NotQuantumReady(signer);
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall(abi.encodeCall(IQorePqc.pqcVerify, (pubkey, signature, message)));
        if (!ok || ret.length != 32) revert PqcUnavailable();
        if (!abi.decode(ret, (bool))) revert BadSignature(signer);
    }

    function _requireReady(address account) private view {
        if (!isQuantumReady(account)) revert NotQuantumReady(account);
    }

    /// Key status decoding follows SisirSeal (aimanmalib/sisir, Apache-2.0).
    function _keyStatus(address account) private view returns (bool ready, bytes memory pubkey) {
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(abi.encodeCall(IQorePqc.pqcKeyStatus, (account)));
        if (!ok || ret.length < KEY_STATUS_MIN_LENGTH) return (false, pubkey);
        (,, uint256 pubkeyOffset) = abi.decode(ret, (bool, uint8, uint256));
        if (pubkeyOffset != KEY_STATUS_PUBKEY_OFFSET) return (false, pubkey);
        bool registered;
        uint8 algorithmId;
        bool possessionProven;
        (registered, algorithmId, pubkey, possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
        ready = registered && possessionProven && algorithmId == ML_DSA_87 && pubkey.length == PUBKEY_LENGTH;
    }
}
