import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse
} from "@simplewebauthn/server";

const FILE = path.resolve("./passkeys.json");
const challenges = new Map();
function read(){try{return JSON.parse(fs.readFileSync(FILE,"utf8"));}catch{return [];}}
function write(x){fs.writeFileSync(FILE,JSON.stringify(x,null,2),{mode:0o600});}
function config(req){
  const host=String(req.headers["x-forwarded-host"]||req.headers.host||"").split(",")[0].trim();
  const proto=String(req.headers["x-forwarded-proto"]||"https").split(",")[0].trim();
  if(!host) throw new Error("Cannot determine dashboard host.");
  return {rpID:host.split(":")[0],origin:proto+"://"+host};
}
export async function registrationOptions(req){
  const {rpID}=config(req), existing=read();
  const options=await generateRegistrationOptions({
    rpName:"WA Control Dashboard",rpID,
    userID:new TextEncoder().encode("wa-control-admin"),
    userName:"admin",userDisplayName:"WA Control Admin",
    attestationType:"none",
    excludeCredentials:existing.map(c=>({id:c.id,transports:c.transports})),
    authenticatorSelection:{residentKey:"preferred",userVerification:"required"}
  });
  challenges.set("register",options.challenge);
  return options;
}
export async function verifyRegistration(req,response){
  const expectedChallenge=challenges.get("register");challenges.delete("register");
  if(!expectedChallenge) throw new Error("Registration expired. Try again.");
  const {origin,rpID}=config(req);
  const result=await verifyRegistrationResponse({response,expectedChallenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true});
  if(!result.verified||!result.registrationInfo) throw new Error("Fingerprint/passkey verification failed.");
  const info=result.registrationInfo, cred=info.credential||{};
  const item={id:cred.id||response.id,publicKey:Buffer.from(cred.publicKey||info.credentialPublicKey).toString("base64"),counter:cred.counter??info.counter??0,transports:response.response?.transports||[]};
  const all=read().filter(x=>x.id!==item.id);all.push(item);write(all);
  return {verified:true};
}
export async function authenticationOptions(req){
  const {rpID}=config(req), all=read();if(!all.length)throw new Error("No fingerprint/passkey registered. First log in with password and register this device.");
  const options=await generateAuthenticationOptions({rpID,allowCredentials:all.map(c=>({id:c.id,transports:c.transports})),userVerification:"required"});
  challenges.set("login",options.challenge);return options;
}
export async function verifyAuthentication(req,response){
  const expectedChallenge=challenges.get("login");challenges.delete("login");
  if(!expectedChallenge)throw new Error("Login challenge expired. Try again.");
  const {origin,rpID}=config(req),stored=read().find(c=>c.id===response.id);
  if(!stored)throw new Error("This device is not registered.");
  const result=await verifyAuthenticationResponse({
    response,expectedChallenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,
    credential:{id:stored.id,publicKey:Buffer.from(stored.publicKey,"base64"),counter:stored.counter,transports:stored.transports}
  });
  if(!result.verified)throw new Error("Fingerprint/passkey verification failed.");
  stored.counter=result.authenticationInfo.newCounter;write(read().map(c=>c.id===stored.id?stored:c));
  return {verified:true};
}
