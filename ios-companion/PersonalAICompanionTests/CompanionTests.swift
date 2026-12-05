import XCTest
@testable import PersonalAICompanion

final class CompanionTests: XCTestCase {
#if DEBUG
    func testLocalDirectHomeAcceptsOnlyExplicitLoopbackWebEntry() throws {
        XCTAssertEqual(LocalDirectHomeLaunch.validatedURL("http://127.0.0.1:8771/web/")?.absoluteString,
                       "http://127.0.0.1:8771/web/")
        XCTAssertEqual(LocalDirectHomeLaunch.validatedURL("http://localhost:8771/web/")?.absoluteString,
                       "http://localhost:8771/web/")
        XCTAssertEqual(LocalDirectHomeLaunch.accessOptionsURL(
            for: try XCTUnwrap(LocalDirectHomeLaunch.validatedURL("http://127.0.0.1:8771/web/")))?.absoluteString,
            "http://127.0.0.1:8771/iphone/api/access/options")
        for unsafe in [
            "https://127.0.0.1:8771/web/", "http://192.168.1.10:8771/web/",
            "http://127.0.0.1/web/", "http://127.0.0.1:80/web/",
            "http://user@127.0.0.1:8771/web/", "http://127.0.0.1:8771/web/?next=/login",
            "http://127.0.0.1:8771/web/#login", "http://127.0.0.1:8771/",
            " http://127.0.0.1:8771/web/ ",
        ] {
            XCTAssertNil(LocalDirectHomeLaunch.validatedURL(unsafe), "Must reject \(unsafe)")
        }
    }

    func testLocalDirectHomeRequiresServerConfirmationAndDisabledSetupRoutes() throws {
        let accepted = Data(#"{"direct_home_dev":true,"creation_available":false,"restore_available":false,"local_setup_available":false}"#.utf8)
        XCTAssertTrue(LocalDirectHomeLaunch.confirmsDirectHome(accepted))
        let publicSetup = Data(#"{"direct_home_dev":true,"creation_available":true,"restore_available":false,"local_setup_available":false}"#.utf8)
        XCTAssertFalse(LocalDirectHomeLaunch.confirmsDirectHome(publicSetup))
        let production = Data(#"{"direct_home_dev":false,"creation_available":true,"restore_available":false,"local_setup_available":true}"#.utf8)
        XCTAssertFalse(LocalDirectHomeLaunch.confirmsDirectHome(production))
        XCTAssertFalse(LocalDirectHomeLaunch.confirmsDirectHome(Data("not-json".utf8)))
    }
#endif

    func testNativeDataPlacementPoliciesUseCanonicalValuesAndClearCopy() {
        XCTAssertEqual(NativeDataPolicy.allCases.map(\.rawValue), [
            "device_only", "progress_only", "sync_everywhere", "on_demand",
        ])
        XCTAssertEqual(NativeDataPolicy.progressOnly.title, "Progress Only — Recommended")
        XCTAssertTrue(NativeDataPolicy.deviceOnly.explanation(runtimeLocation: "vishnu.local").contains("vishnu.local"))
        XCTAssertTrue(NativeDataPolicy.syncEverywhere.explanation(runtimeLocation: "vishnu.local")
            .contains("never moves existing data"))
        XCTAssertTrue(NativeDataPolicy.onDemand.explanation(runtimeLocation: "vishnu.local")
            .contains("No automatic copies"))
    }

    func testNativeDataStorageSettingsRouteUsesValidatedSecureRuntimeOrigin() throws {
        XCTAssertEqual(
            NativeDataStorageRoute.settingsURL(baseURL: "https://vishnu.example:8443", allowLocalHTTP: false)?.absoluteString,
            "https://vishnu.example:8443/iphone/#settings/storage"
        )
        XCTAssertEqual(
            NativeDataStorageRoute.settingsURL(baseURL: "http://127.0.0.1:8771", allowLocalHTTP: true)?.absoluteString,
            "http://127.0.0.1:8771/iphone/#settings/storage"
        )
        XCTAssertNil(NativeDataStorageRoute.settingsURL(baseURL: "http://127.0.0.1:8771", allowLocalHTTP: false))
        XCTAssertNil(NativeDataStorageRoute.settingsURL(baseURL: "http://vishnu.example", allowLocalHTTP: true))
    }

    func testPairRequestEncodesIOSPlatform() throws {
        let data = try JSONEncoder().encode(PairRequest(token:"token",code:"123456",name:"iPhone",platform:"ios"))
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with:data) as? [String:Any])
        XCTAssertEqual(object["platform"] as? String,"ios")
        XCTAssertEqual(object["code"] as? String,"123456")
    }

    func testInsecureTransportHasExplicitSecurityMessage() {
        XCTAssertTrue(CompanionError.insecureTransport.localizedDescription.lowercased().contains("https"))
    }

    func testPairResponseDecodesServerShape() throws {
        let json = #"{"device":{"id":"ios-device"},"bearer_token":"placeholder"}"#.data(using:.utf8)!
        let value = try JSONDecoder().decode(PairResponse.self,from:json)
        XCTAssertEqual(value.device.id,"ios-device")
        XCTAssertEqual(value.bearer_token,"placeholder")
    }

    func testOwnerSessionInventoryDecodesBoundedServerProjection() throws {
        let json = #"{"current_session_id":"ios-session","scope":"all_trusted_devices","sessions":[{"id":"ios-session","created_at":100,"last_seen_at":150,"expires_at":200,"kind":"native","current":true,"same_device":true,"device_name":"This iPhone","device_platform":"ios"},{"id":"browser-session","created_at":110,"last_seen_at":160,"expires_at":210,"kind":"browser","current":false,"same_device":false,"device_name":"Travel phone","device_platform":"ios"}]}"#.data(using: .utf8)!
        let inventory = try JSONDecoder().decode(OwnerSessionInventory.self, from: json)
        XCTAssertEqual(inventory.scope, "all_trusted_devices")
        XCTAssertEqual(inventory.sessions.count, 2)
        XCTAssertTrue(inventory.sessions[0].isCurrent)
        XCTAssertTrue(inventory.sessions[1].isRemote)
        XCTAssertEqual(inventory.sessions[1].title, "Browser session")
        XCTAssertEqual(inventory.sessions[1].deviceLabel, "Travel phone · ios")
    }

    func testPairingQRParsesAndNormalizesOrigin() throws {
        let token = String(repeating:"a",count:32)
        let raw = "vishnu://pair?v=1&base=https%3A%2F%2Fvishnu.example.test%2Fignored&token=\(token)&code=123456&expires=9999999999"
        let payload = try PairingPayload.parse(raw,now:Date(timeIntervalSince1970:100))
        XCTAssertEqual(payload.version,1)
        XCTAssertEqual(payload.baseURL,"https://vishnu.example.test")
        XCTAssertEqual(payload.token,token)
        XCTAssertEqual(payload.code,"123456")
    }

    func testZeroConfigQRUsesServiceIdentityAndPinnedCertificate() throws {
        let token=String(repeating:"b",count:32)
        let service="0123456789abcdef0123456789abcdef"
        let pin=String(repeating:"ab",count:32)
        let raw="vishnu://pair?v=2&service=\(service)&fp=\(pin)&token=\(token)&code=654321&expires=9999999999&fallback=https%3A%2F%2Frelay.example.test"
        let payload=try PairingPayload.parse(raw,now:Date(timeIntervalSince1970:100))
        XCTAssertTrue(payload.zeroConfig)
        XCTAssertNil(payload.baseURL)
        XCTAssertEqual(payload.serviceID,service)
        XCTAssertEqual(payload.certSHA256,pin)
        XCTAssertEqual(payload.fallbackURL,"https://relay.example.test")
    }

    func testZeroConfigQRRejectsInvalidTLSFingerprint() {
        let token=String(repeating:"a",count:32)
        let raw="vishnu://pair?v=2&service=0123456789abcdef&fp=bad&token=\(token)&code=123456&expires=9999999999"
        XCTAssertThrowsError(try PairingPayload.parse(raw,now:Date(timeIntervalSince1970:100))) { error in
            XCTAssertEqual(error as? PairingPayloadError,.invalidFingerprint)
        }
    }

    func testPairingQRRejectsExpiredOffer() {
        let token = String(repeating:"a",count:32)
        let raw = "vishnu://pair?v=1&base=https%3A%2F%2Fvishnu.example.test&token=\(token)&code=123456&expires=100"
        XCTAssertThrowsError(try PairingPayload.parse(raw,now:Date(timeIntervalSince1970:101))) { error in
            XCTAssertEqual(error as? PairingPayloadError,.expired)
        }
    }

    func testPairingOriginRejectsRemotePlainHTTP() {
        XCTAssertThrowsError(try PairingPayload.normalizeOrigin("http://vishnu.example.test")) { error in
            XCTAssertEqual(error as? PairingPayloadError,.insecureURL)
        }
        XCTAssertEqual(try PairingPayload.normalizeOrigin("http://localhost:8766/path",allowLocalHTTP:true),"http://localhost:8766")
    }

    func testMobileDataPlaneStoresOnlyProgressProjection() async throws {
        let store=MobileDataPlaneStore()
        let id="test:\(UUID().uuidString)"
        let result=try await store.put(globalID:id,entityType:"project",version:1,payload:[
            "project_name":"Rudra",
            "status":"active",
            "next_step":"Finish homepage",
            "private_detail":"must not replicate"
        ])
        let payload=try XCTUnwrap(result["payload"] as? [String:Any])
        XCTAssertEqual(payload["project_name"] as? String,"Rudra")
        XCTAssertEqual(payload["next_step"] as? String,"Finish homepage")
        XCTAssertNil(payload["private_detail"])
        let status=await store.status()
        XCTAssertEqual(status["pending_local_events"] as? Int,0)
        XCTAssertEqual(status["raw_file_bytes_stored"] as? Bool,false)
        let localStatus=await store.localStatus()
        XCTAssertEqual(localStatus.rawFileBytesStored,false)
        XCTAssertEqual(localStatus.secretsStored,false)
        XCTAssertEqual(localStatus.fileProtection,"complete")
    }

    func testMobileDataPlaneRejectsSecretRawContentAndDivergentSameVersion() async throws {
        let store=MobileDataPlaneStore()
        let id="test:\(UUID().uuidString)"
        do {
            _=try await store.put(globalID:id,entityType:"project",version:1,payload:["status":"active","api_key":"secret"])
            XCTFail("secret-bearing progress must fail closed")
        } catch {
            XCTAssertTrue(error.localizedDescription.lowercased().contains("prohibited"))
        }
        do {
            _=try await store.put(globalID:id,entityType:"project",version:1,payload:["status":"active","file_bytes":"raw"])
            XCTFail("raw file bytes must fail closed")
        } catch {
            XCTAssertTrue(error.localizedDescription.lowercased().contains("prohibited"))
        }
        _=try await store.put(globalID:id,entityType:"project",version:3,payload:["status":"new"])
        let stale=try await store.put(globalID:id,entityType:"project",version:2,payload:["status":"old"])
        XCTAssertEqual(stale["conflict"] as? Bool,true)
        let divergent=try await store.put(globalID:id,entityType:"project",version:3,payload:["status":"different"])
        XCTAssertEqual(divergent["conflict"] as? Bool,true)
    }

    func testLocalOfflineProgressRemainsPendingUntilAcknowledged() async throws {
        let store=MobileDataPlaneStore()
        let id="test-local:\(UUID().uuidString)"
        let result=try await store.putLocal(globalID:id,entityType:"project",payload:[
            "project_name":"Rudra","status":"active","next_step":"Continue on laptop"
        ])
        XCTAssertEqual(result["applied"] as? Bool,true)
        XCTAssertEqual(result["version"] as? Int,1)
        let sourceEventID=try XCTUnwrap(result["source_event_id"] as? String)
        let pending=await store.pending()
        let events=try XCTUnwrap(pending["events"] as? [[String:Any]])
        XCTAssertEqual(events.count,1)
        XCTAssertEqual(events[0]["source_event_id"] as? String,sourceEventID)
        let payload=try XCTUnwrap(events[0]["payload"] as? [String:Any])
        XCTAssertEqual(payload["next_step"] as? String,"Continue on laptop")
        let acknowledged=try await store.acknowledge(sourceEventID:sourceEventID)
        XCTAssertTrue(acknowledged)
        let after=await store.pending()
        XCTAssertEqual((after["events"] as? [[String:Any]])?.count,0)
    }
}
